//! The application owns one local listener. A transient bind failure or a
//! stopped worker should not leave every MCP peer offline until next launch.
use super::{local_tools, Server};
use serde_json::{json, Value};
use std::time::{Duration, Instant};

pub(super) enum ChannelState {
    Disabled,
    Listening(Server),
    Failed(String, Instant),
}
impl ChannelState {
    pub(super) fn needs_repair(&self, now: Instant) -> bool {
        match self {
            Self::Disabled => false,
            Self::Listening(server) => !server.is_listening(),
            Self::Failed(_, deadline) => now >= *deadline,
        }
    }

    pub(super) fn configure(
        &mut self,
        enabled: bool,
        now: Instant,
        start: impl FnOnce() -> Result<Server, String>,
    ) -> Value {
        if !enabled {
            *self = Self::Disabled;
        } else if matches!(self, Self::Disabled) || self.needs_repair(now) {
            // Release any old endpoint before binding the replacement. A
            // persistent failure retries at most once every five seconds.
            *self = Self::Disabled;
            *self = match start() {
                Ok(server) => Self::Listening(server),
                Err(error) => Self::Failed(error, now + Duration::from_secs(5)),
            };
        }
        let (listening, notice) = match &*self {
            Self::Disabled => (false, None),
            Self::Listening(server) if server.is_listening() => (true, None),
            Self::Listening(_) => (false, Some("The local tools channel stopped. Retrying.")),
            Self::Failed(error, _) => (false, Some(error.as_str())),
        };
        json!({"supported":local_tools::supported(),"enabled":enabled,"listening":listening,"notice":notice})
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::tools::{published_read, questions};

    #[test]
    fn unpublished_tools_are_transient_but_an_explicit_off_is_empty() {
        let gate = questions::Gate::default();
        assert!(published_read("host_tools", None, &gate).unwrap().is_err());
        let off = json!({"settings":{"agentMessages":false}});
        assert_eq!(
            published_read("host_tools", Some(&off), &gate)
                .unwrap()
                .unwrap(),
            json!({"tools":[]})
        );
    }

    #[test]
    fn transient_bind_failures_retry_without_reopening_a_disabled_endpoint() {
        let now = Instant::now();
        let mut state = ChannelState::Disabled;
        let first = state.configure(true, now, || Err("occupied".into()));
        assert_eq!(first["notice"], "occupied");
        let same = state.configure(true, now + Duration::from_secs(4), || panic!());
        assert_eq!(first, same);
        let retry = state.configure(true, now + Duration::from_secs(5), || Err("second".into()));
        assert_eq!(retry["notice"], "second");
        let off = state.configure(false, now + Duration::from_secs(10), || panic!());
        assert_eq!(off["enabled"], false);
        assert!(off["notice"].is_null());
    }
}
