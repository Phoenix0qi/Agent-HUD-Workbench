//! Agent messages (`agent_hud_messaging`): the tool group through which agents
//! message, start and read other agent sessions on this computer. Its calls
//! come from the local tools channel and run on the caller's thread, never
//! with the application's lock held. A look every 5 seconds, while a message
//! still waits for something, captures deliveries and throws planes back.
//!
//! The sends go through the product's own senders when it has some
//! (`ProductExtension::delivery`), else through the host's: the app's data
//! folder keeps their receipts, and the host follows a started Claude job
//! into the desktop app itself.
use crate::{
    activity,
    backend::{published, Backend, Published},
    claude_plugin::ClaudePlugin,
    extension::Delivery,
    service::{lock_within, Fair},
};
use agent_hud_messaging::{Host, Messaging, Places, Preferences, Turns, UserChat};
use agent_hud_runtime::delivery::{
    Handoffs, LocalClientPaths, LocalClients, NativeCodexTransport, SessionStarts, StartConfig,
};
use serde_json::Value;
use std::{
    path::PathBuf,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc, Arc, Mutex, PoisonError, Weak,
    },
    thread::JoinHandle,
    time::{Duration, Instant, SystemTime},
};
use tauri::Manager;

const LOOK: Duration = Duration::from_secs(5);
const BUSY: &str = "Agent HUD is busy. Please retry once the current operation finishes.";
pub(crate) const USER_WAIT: Duration = Duration::from_secs(6);
const LOOK_WAIT: Duration = Duration::from_secs(2);

/// The host's own senders: their receipts, and the Claude jobs it follows.
struct Own {
    clients: Arc<LocalClients>,
    starts: SessionStarts,
    handoffs: Mutex<Handoffs>,
}

pub(crate) struct AgentMessages {
    messaging: Mutex<Messaging>,
    read_state_client: StartConfig,
    chat: UserChat,
    conversations: Option<Arc<dyn Turns>>,
    own: Option<Arc<Own>>,
    backend: Weak<Fair<Backend>>,
    published: Published,
    looks: Mutex<Option<(mpsc::Sender<()>, JoinHandle<()>)>>,
}

impl AgentMessages {
    /// Use the same Codex home as messaging, without holding a chat lock
    /// while the local app-server handles the receipt.
    pub(crate) fn set_codex_read_state(
        &self,
        id: &str,
        read: bool,
        expected: Option<&str>,
    ) -> Result<Value, String> {
        self.read_state_client
            .set_codex_read_state(id, read, expected)
            .map_err(|error| error.to_string())
    }

    /// Agent messages over the product's senders, else the host's own in
    /// `data` (the app's data folder; the demo's own folder in the demo).
    pub(crate) fn start(
        app: &tauri::AppHandle,
        backend: Weak<Fair<Backend>>,
        published: Published,
        product: Option<Delivery>,
        data: PathBuf,
    ) -> Result<Arc<Self>, String> {
        let (delivery, own) = match product {
            Some(delivery) => (delivery, None),
            None => own_delivery(app, data)?,
        };
        let places = Places {
            codex_data: delivery.starts.codex_data.clone(),
            applications: delivery.starts.codex_applications(),
            codex_command: delivery.starts.codex_executable.is_some(),
        };
        let read_state_client = delivery.starts.clone();
        let starts = SessionStarts::new(delivery.starts, delivery.start_receipts)
            .map_err(|error| error.to_string())?
            .with_deepseek_channel(delivery.clients.deepseek_channel());
        let flights = app.clone();
        let messaging = Messaging::new(
            &delivery.directory,
            places,
            delivery.clients,
            starts,
            delivery.follow,
            Arc::new(move |flight| activity::publish(&flights, "hud:flight", &flight)),
        );
        let owner = Arc::new(Self {
            read_state_client,
            chat: messaging.user_chat(),
            messaging: Mutex::new(messaging),
            conversations: delivery.conversations,
            own,
            backend,
            published,
            looks: Mutex::new(None),
        });
        let (stop, stopped) = mpsc::channel::<()>();
        let looker = Arc::downgrade(&owner);
        let thread = std::thread::Builder::new()
            .name("agenthud-messages".into())
            .spawn(move || {
                while let Err(mpsc::RecvTimeoutError::Timeout) = stopped.recv_timeout(LOOK) {
                    match looker.upgrade() {
                        Some(owner) => owner.look(),
                        None => break,
                    }
                }
            })
            .map_err(|error| error.to_string())?;
        *owner.looks.lock().unwrap_or_else(PoisonError::into_inner) = Some((stop, thread));
        Ok(owner)
    }

    /// The group's tools while it is on, as the relay lists them.
    pub(crate) fn tools(snapshot: &Value) -> Value {
        Messaging::tools(&Preferences::read(&snapshot["settings"]))
    }

    /// One tool call from the relay: `{name, arguments, caller}`.
    pub(crate) fn call(&self, params: &Value, active: &AtomicBool) -> Result<Value, String> {
        let mut messaging = lock_within(&self.messaging, USER_WAIT).ok_or(BUSY)?;
        let snapshot = self.snapshot()?;
        let query = self.query_until(Instant::now() + USER_WAIT);
        let host = Host {
            snapshot: &snapshot,
            query: &query,
            conversations: self.conversations.as_deref(),
        };
        if !active.load(Ordering::Acquire) {
            return Err("Local tools are disabled".into());
        }
        messaging.call(params, &host, chrono::Utc::now().timestamp_millis())
    }

    /// Runs `work` with the group's senders and this moment's facts, for the
    /// person's own words from the HUD's clipboard window, which do not need
    /// the group switched on.
    pub(crate) fn as_user<T>(
        &self,
        work: impl FnOnce(&mut Messaging, &Host<'_>) -> T,
    ) -> Result<T, String> {
        let mut messaging = lock_within(&self.messaging, USER_WAIT).ok_or(BUSY)?;
        let snapshot = self.snapshot()?;
        let query = self.query_until(Instant::now() + USER_WAIT);
        let host = Host {
            snapshot: &snapshot,
            query: &query,
            conversations: self.conversations.as_deref(),
        };
        Ok(work(&mut messaging, &host))
    }

    /// An exact desktop reply or a new conversation must not wait for
    /// another session's turn, the MCP journal, or an all-recipient scan.
    /// Only an uncached older row or a project catalog needs the backend.
    pub(crate) fn with_chat<T>(
        &self,
        wait: Duration,
        work: impl FnOnce(&UserChat, &Host<'_>) -> Result<T, String>,
    ) -> Result<T, String> {
        let snapshot = self.snapshot()?;
        let query = self.query_until(Instant::now() + wait);
        let host = Host {
            snapshot: &snapshot,
            query: &query,
            conversations: None,
        };
        work(&self.chat, &host)
    }

    /// The 5-second look: the host's own senders' receipts and moves, and
    /// the messages that still wait for something while the group is on.
    fn look(&self) {
        if let Some(own) = &self.own {
            let _ = own.clients.maintain(SystemTime::now());
            own.handoffs
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .hand_off_stopped(&own.starts, |session| own.clients.waits_for(session));
        }
        let Ok(snapshot) = self.snapshot() else {
            return;
        };
        if !Preferences::read(&snapshot["settings"]).enabled {
            return;
        }
        let Some(mut messaging) = lock_within(&self.messaging, Duration::ZERO) else {
            return;
        };
        if !messaging.waiting() {
            return;
        }
        let query = self.query_until(Instant::now() + LOOK_WAIT);
        let host = Host {
            snapshot: &snapshot,
            query: &query,
            conversations: self.conversations.as_deref(),
        };
        messaging.maintain(&host, chrono::Utc::now().timestamp_millis());
    }

    fn snapshot(&self) -> Result<Arc<Value>, String> {
        if self.backend.strong_count() == 0 {
            return Err("The application is stopping".into());
        }
        published(&self.published).ok_or_else(|| "Application data is loading".into())
    }

    /// The app's queries (`session_detail` pages), each under the
    /// application's lock only while it runs.
    /// Share one wait budget across all pages, including the 5-second look.
    fn query_until(&self, deadline: Instant) -> impl Fn(&str, Value) -> Result<Value, String> {
        let backend = self.backend.clone();
        move |method, params| {
            let backend = backend.upgrade().ok_or("The application is stopping")?;
            let mut backend = backend
                .lock_within(deadline.saturating_duration_since(Instant::now()))
                .ok_or(BUSY)?;
            backend.runtime.local_query(method, params)
        }
    }

    pub(crate) fn stop(&self) {
        let looks = self
            .looks
            .lock()
            .unwrap_or_else(PoisonError::into_inner)
            .take();
        if let Some((stop, thread)) = looks {
            let _ = stop.send(());
            let _ = thread.join();
        }
    }
}

/// The host's own senders, over `data` and Agent HUD's plugins' folders.
fn own_delivery(
    app: &tauri::AppHandle,
    data: PathBuf,
) -> Result<(Delivery, Option<Arc<Own>>), String> {
    let home = agent_hud_runtime::home_directory()?;
    let config = StartConfig::find(&home);
    let receipts = data.join("local-client-receipts");
    let clients = LocalClients::with_transport(
        LocalClientPaths {
            claude_channel: app.state::<ClaudePlugin>().channel_directory(),
            codex_data: config.codex_data.clone(),
            receipts: receipts.clone(),
        },
        Vec::new(),
        Arc::new(NativeCodexTransport {
            queue: config.codex_queue(),
        }),
        Duration::from_secs(15),
    )
    .map_err(|error| error.to_string())?
    .recording_deliveries(Some(data.clone()))
    .with_deepseek_channel(Some(agent_hud_runtime::deepseek_plugin::channel_directory(
        &data,
    )));
    let clients = Arc::new(clients);
    let start_receipts = receipts.join("starts");
    let starts = SessionStarts::new(config.clone(), start_receipts.clone())
        .map_err(|error| error.to_string())?;
    let own = Arc::new(Own {
        clients: clients.clone(),
        handoffs: Mutex::new(Handoffs::load(&starts)),
        starts,
    });
    let follower = own.clone();
    let delivery = Delivery {
        clients,
        starts: config,
        start_receipts,
        directory: data,
        follow: Arc::new(move |receipt| {
            let waiting = receipt
                .session_id
                .as_deref()
                .is_some_and(|session| follower.clients.waits_for(session));
            follower
                .handoffs
                .lock()
                .unwrap_or_else(PoisonError::into_inner)
                .follow(&follower.starts, &receipt, waiting);
        }),
        conversations: None,
    };
    Ok((delivery, Some(own)))
}
