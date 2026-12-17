use super::*;
fn row(id: &str, folder: &Path) -> Value {
    json!({"id":id,"name":"日报","roots":[{"path":folder}]})
}
#[test]
fn paginated_projects_require_unique_root() {
    let dir = tempfile::tempdir().unwrap();
    let folder = dir.path();
    for ambiguous in [false, true] {
        let mut calls = 0;
        let response = find_project(folder, |params| {
            calls += 1;
            if calls == 1 {
                assert!(params["cursor"].is_null());
                let first = if ambiguous {
                    folder.to_path_buf()
                } else {
                    folder.join("other")
                };
                return Ok(json!({"data":[row("p1",&first)],"nextCursor":"next"}));
            }
            assert_eq!(params["cursor"], "next");
            Ok(json!({"data":[row("p2",folder)],"nextCursor":null}))
        });
        assert_eq!(calls, 2);
        if ambiguous {
            assert!(matches!(response, Err(Failure::Rejected(_))))
        } else {
            assert_eq!(response.unwrap(), Some("p2".to_owned()))
        }
    }
}

#[test]
fn new_project_must_be_listed_and_match_name_and_folder() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path();
    for case in ["ok", "duplicate", "missing", "different"] {
        let mut calls = 0;
        let mut writes = 0;
        let response = create_project(path, "日报", |method, params, mutation| {
            calls += 1;
            let project = row("p", path);
            if mutation {
                writes += 1;
                assert_eq!(method, "project/create");
                assert_eq!(params["name"], "日报");
                assert_eq!(params["roots"][0]["path"], json!(path));
                assert!(params["idempotencyKey"].is_string());
                return Ok(json!({"project":project}));
            }
            assert_eq!(method, "project/list");
            let mut items = vec![];
            if case == "duplicate" || (calls > 1 && case != "missing") {
                items.push(if case == "different" {
                    row("other", path)
                } else {
                    project
                });
            }
            Ok(json!({"data":items,"nextCursor":null}))
        });
        match case {
            "ok" => assert_eq!(response, Ok(json!({"root":path,"label":"日报"}))),
            "duplicate" => assert_eq!(response, Err(Failure::IdentityConflict)),
            _ => assert_eq!(response, Err(Failure::AcceptanceUncertain)),
        }
        assert_eq!(writes, usize::from(case != "duplicate"));
        assert!(std::fs::read_dir(path).unwrap().next().is_none());
    }
}

#[test]
fn verify_project_and_cwd_before_allowing_any_text_to_be_queued() {
    let d = tempfile::tempdir().unwrap();
    let folder = d.path();
    for case in [
        "registered",
        "historic",
        "wrong id",
        "wrong cwd",
        "unexpected id",
    ] {
        let mut calls = 0;
        let bound = case != "historic" && case != "unexpected id";
        let result = start_bound(
            folder,
            json!({"cwd":folder,"ephemeral":false}),
            |method, params, write| {
                calls += 1;
                if calls == 1 {
                    assert!(!write);
                    assert_eq!(method, "project/list");
                    let data = if bound {
                        vec![row("p1", folder)]
                    } else {
                        vec![]
                    };
                    return Ok(json!({"data":data,"nextCursor":null}));
                }
                assert!(write);
                assert_eq!(method, "thread/start");
                assert_eq!(params["cwd"], json!(folder));
                assert_eq!(params["projectId"].as_str(), bound.then_some("p1"));
                let cwd = if case == "wrong cwd" {
                    folder.join("other")
                } else {
                    folder.to_path_buf()
                };
                let id = match case {
                    "wrong id" | "unexpected id" => Some("p2"),
                    "historic" => None,
                    _ => Some("p1"),
                };
                Ok(json!({"thread":{"cwd":cwd,"projectId":id}}))
            },
        );
        assert_eq!(calls, 2);
        if case == "registered" || case == "historic" {
            assert!(result.is_ok())
        } else {
            assert_eq!(result, Err(Failure::AcceptanceUncertain))
        }
    }
}
