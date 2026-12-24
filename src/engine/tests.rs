use super::*;
use crate::store::{Action, Config};
use std::{
    fs,
    process::Command,
    sync::atomic::{AtomicUsize, Ordering},
    time::Instant,
};

#[test]
fn evidence_ids_match_exactly_with_negative_control() {
    let mut caught = 0;
    for n in 0..=4usize {
        for len in 0..=5 {
            for mut x in 0..6usize.pow(len) {
                let ids = (0..len)
                    .map(|_| {
                        let a = x % 6;
                        x /= 6;
                        a
                    })
                    .collect::<Vec<_>>();
                let reference = ids.len() == n && (1..=n).all(|id| ids.contains(&id));
                assert_eq!(exact_ids(ids.iter().copied(), n), reference);
                if ids.len() == n && !reference {
                    caught += 1;
                }
            }
        }
    }
    assert!(caught > 0);
}
fn setup(tmp: &Path, n: usize) -> Result<(Arc<Store>, Config)> {
    let src =
        std::env::var_os("STRATACODE_FIXTURE").context("See README for the pinned Git fixture")?;
    let project = tmp.join("project");
    ensure!(
        Command::new("git")
            .args(["clone", "--quiet", "--no-hardlinks", "--local", "--"])
            .arg(src)
            .arg(&project)
            .status()?
            .success(),
        "Fixture clone failed"
    );
    let project = project.display().to_string();
    ensure!(
        external(workspace::head(&project))? == "7fd1a60b01f91b314f59955a4e4d4e80d8edf11d",
        "Unexpected fixture"
    );
    let (tx, rx) = mpsc::channel();
    thread::spawn(move || for _ in rx {});
    let store = Store::open(&tmp.join("state"), tx)?;
    let mut task = (1..=n)
        .map(|i| format!("Fix typo in greeting {i}"))
        .collect::<Vec<_>>()
        .join("\n");
    task.push_str("\nFix typo in greeting 1");
    let config = Config {
        project,
        task,
        provider: "llamacpp".into(),
        model: "sol".into(),
        advisor: "astra".into(),
        agent: String::new(),
        chat: None,
        scheduled: false,
        tools: false,
        limit: 12,
        budget: 28,
        test: "git".into(),
        confirmed: true,
        worker_model: None,
        paid_advisor: None,
        paid_limit_cents: None,
    };
    Ok((store, config))
}
fn answer(value: serde_json::Value) -> Result<Reply, String> {
    Ok(Reply {
        activity: vec![],
        text: value.to_string(),
        input: 7,
        cached: None,
        output: 2,
    })
}
fn verdict(id: usize, pass: bool) -> serde_json::Value {
    json!({"id":id,"pass":pass,"evidence":format!("greeting{id}.txt has the expected greeting")})
}
fn edit(id: usize) -> serde_json::Value {
    json!({"edits":[{"path":format!("greeting{id}.txt"),"before":"","after":"Hello\n"}]})
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn twelve_parallel_workers_and_independent_review() -> Result<()> {
    static ARRIVED: AtomicUsize = AtomicUsize::new(0);
    let tmp = tempfile::tempdir()?;
    let (db, c) = setup(tmp.path(), 12)?;
    db.notes(&c.project, Some("Shared convention".into()))?;
    let id = db.start(c.clone(), false)?;
    assert!(db.start(c.clone(), false).is_err());
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|_, model, _, prompt, _| {
            assert!(prompt.contains("Shared convention"));
            if prompt.contains("Plan the work.") {
                assert_eq!(model, "sol");
                return answer(
                    json!({"items":(1..=12).map(|id|json!({"id":id,"wave":1,"effort":"low","focus":"greetings"})).collect::<Vec<_>>()}),
                );
            }
            if prompt.contains("Independently review") {
                assert_eq!(model, "astra");
                for id in 1..=12 {
                    assert!(prompt.contains(&format!("greeting{id}.txt")));
                }
                return answer(
                    json!({"items":(1..=12).map(|id|verdict(id,true)).collect::<Vec<_>>()}),
                );
            }
            ARRIVED.fetch_add(1, Ordering::SeqCst);
            let t = Instant::now();
            while ARRIVED.load(Ordering::SeqCst) < 12 && t.elapsed() < Duration::from_secs(15) {
                thread::sleep(Duration::from_millis(10));
            }
            assert_eq!(ARRIVED.load(Ordering::SeqCst), 12);
            let id = prompt
                .split("Implement only item ")
                .nth(1)
                .unwrap()
                .split('.')
                .next()
                .unwrap()
                .parse()
                .unwrap();
            answer(edit(id))
        },
    };
    job.execute()?;
    let state = db.get(id)?;
    assert_eq!(
        (state.status.as_str(), state.items.len(), state.used),
        ("complete", 12, 14)
    );
    assert_eq!(db.detail(id)?["done"], 12);
    let team = db.run_team(state.config.chat, Some(id))?;
    let turns = team["turns"].as_array().unwrap();
    assert_eq!(turns.len(), 14);
    assert_eq!(turns.iter().filter(|t| t["item"].is_number()).count(), 12);
    assert!(turns.iter().all(|t| t["state"] == "replied"));
    assert!(!team.to_string().contains("Shared convention"));
    let call = turns[0]["call"].as_i64().unwrap();
    let messages = db.agent_turn(id, call)?;
    assert!(
        messages["request"]
            .as_str()
            .unwrap()
            .contains("Shared convention")
    );
    assert!(messages["reply"].as_str().unwrap().contains("greetings"));
    assert!(db.agent_turn(id + 1, call).is_err());
    assert!(db.run_team(Some(-1), Some(id)).is_err());
    for i in 1..=12 {
        let name = format!("greeting{i}.txt");
        assert!(Path::new(&state.tree).join(&name).exists());
        assert!(!Path::new(&c.project).join(&name).exists());
    }
    assert_eq!(db.snapshot()?["usage"][0]["input"], 13 * 7);
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn atomic_budget_steering_cancellation_and_restart() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut c) = setup(tmp.path(), 1)?;
    c.budget = 5;
    c.confirmed = false;
    assert!(db.start(c.clone(), false).is_err());
    c.confirmed = true;
    let id = db.start(c, false)?;
    assert_eq!(db.get(id)?.items.len(), 1);
    let count = thread::scope(|s| {
        let requests = (0..12)
            .map(|_| s.spawn(|| db.reserve(id, 1, "test", ("llamacpp", "sol"), "prompt")))
            .collect::<Vec<_>>();
        requests
            .into_iter()
            .map(|t| t.join().unwrap())
            .filter(Result::is_ok)
            .count()
    });
    assert_eq!(count, 5);
    db.change(id, Action::Steer("Keep punctuation".into()), false)?;
    assert!(
        db.update(id, 1, |r, _| {
            r.status = "complete".into();
            Ok(())
        })
        .is_err()
    );
    assert!(db.reserve(id, 2, "test", ("llamacpp", "sol"), "").is_err());
    db.change(id, Action::Cancel, false)?;
    assert!(!db.current(id, 2));
    db.change(id, Action::Resume(11), false)?;
    let sender = db.queue.clone();
    drop(db);
    let reopened = Store::open(&tmp.path().join("state"), sender)?;
    let r = reopened.get(id)?;
    assert_eq!((r.status.as_str(), r.used, r.revision), ("blocked", 5, 3));
    assert_eq!(r.instructions, ["Keep punctuation"]);
    assert_eq!(r.items[0].text, "Fix typo in greeting 1");
    assert_eq!(reopened.snapshot()?["usage"][0]["calls"], 5);
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn malformed_edit_escalates_and_rejected_work_gets_one_repair() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, c) = setup(tmp.path(), 1)?;
    let id = db.start(c, false)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|_, model, _, prompt, _| {
            if prompt.contains("Implement only") {
                if model == "sol" {
                    return answer(json!({"edits":[]}));
                }
                return answer(edit(1));
            }
            assert_eq!(model, "astra");
            if prompt.contains("As senior advisor") {
                return answer(
                    json!({"edits":[{"path":"greeting1.txt","before":"Hello","after":"Greetings"}]}),
                );
            }
            answer(json!({"items":[verdict(1,prompt.contains("+Greetings"))]}))
        },
    };
    job.execute()?;
    let state = db.get(id)?;
    assert_eq!(
        (state.status.as_str(), state.used, state.items[0].attempts),
        ("complete", 5, 2)
    );
    assert_eq!(state.order, [1, 100]);
    assert!(state.diff.contains("+Greetings"));
    assert!(job.repair(Path::new(&state.tree)).is_err());
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn manual_steer_during_execution_rejects_stale_answer() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut c) = setup(tmp.path(), 1)?;
    c.provider = "devin".into();
    let id = db.start(c, false)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &providers::coding_session(),
    };
    let r = db.get(id)?;
    thread::scope(|scope| -> Result<()> {
        let t = scope.spawn(|| {
            job.ask(
                &r,
                "worker",
                None,
                ("devin", "manual"),
                "medium",
                "First prompt".into(),
            )
        });
        let start = Instant::now();
        let call = loop {
            if let Some(n) = db.detail(id)?["pending"]["call"].as_i64() {
                break n;
            }
            ensure!(start.elapsed() < Duration::from_secs(3), "No handoff");
            thread::sleep(Duration::from_millis(20));
        };
        assert_eq!(db.run_team(None, Some(id))?["turns"][0]["state"], "waiting");
        db.change(id, Action::Steer("Make it formal".into()), false)?;
        assert_eq!(
            db.run_team(None, Some(id))?["turns"][0]["state"],
            "superseded"
        );
        assert!(db.agent_turn(id, call)?["reply"].is_null());
        assert!(db.respond(id, call, "old work").is_err());
        assert!(t.join().unwrap().is_err());
        Ok(())
    })?;
    assert!(db.detail(id)?["pending"].is_null());
    assert_eq!(db.get(id)?.instructions, ["Make it formal"]);
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn real_node_failure_stops_review_then_resume_replays_without_repeating_worker() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut c) = setup(tmp.path(), 1)?;
    c.test = "node".into();
    let id = db.start(c, false)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|_, _, _, prompt, _| {
            assert!(prompt.contains("Implement only"));
            answer(
                json!({"edits":[{"path":"bad.test.js","before":"","after":"throw Error('failure')\n"}]}),
            )
        },
    };
    let err = job.execute().unwrap_err().to_string();
    assert!(err.contains("node checks failed"), "{err}");
    job.change(|s| s.block(&err))?;
    db.change(id, Action::Resume(10), false)?;
    let retry = Job {
        db: &db,
        id,
        rev: 2,
        generate: &|_, _, _, _, _| panic!("unexpected repeated inference"),
    };
    assert!(
        retry
            .execute()
            .unwrap_err()
            .to_string()
            .contains("node checks failed")
    );
    let r = db.get(id)?;
    assert_eq!(r.used, 1);
    assert!(fs::read_to_string(Path::new(&r.tree).join("bad.test.js"))?.contains("failure"));
    Ok(())
}
#[test]
#[ignore = "uses disposable pinned fixture"]
fn steering_keeps_integrated_edits_but_invalidates_approvals() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, c) = setup(tmp.path(), 1)?;
    let id = db.start(c, false)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|_, _, _, p, _| {
            if p.contains("Implement only") {
                answer(edit(1))
            } else {
                answer(json!({"items":[verdict(1,true)]}))
            }
        },
    };
    job.execute()?;
    db.change(id, Action::Steer("Preserve greeting".into()), false)?;
    let second = Job {
        db: &db,
        id,
        rev: 2,
        generate: &|_, _, _, p, _| {
            assert!(
                p.contains("Independently review")
                    && p.contains("Preserve greeting")
                    && p.contains("+Hello")
            );
            answer(json!({"items":[verdict(1,true)]}))
        },
    };
    let err = second.execute().unwrap_err();
    assert!(err.to_string().contains("omitted"));
    second.change(|s| s.block(&err.to_string()))?;
    assert_eq!(db.detail(id)?["done"], 0);
    db.change(id, Action::Resume(6), false)?;
    let third = Job {
        db: &db,
        id,
        rev: 3,
        generate: &|_, _, _, p, _| {
            assert!(p.contains("Independently review"));
            answer(json!({"items":[verdict(1,true)],"instructions":[verdict(1,true)]}))
        },
    };
    third.execute()?;
    assert_eq!(db.get(id)?.used, 4);
    assert_eq!(db.detail(id)?["done"], 1);
    Ok(())
}

fn paid_fixture(
    tmp: &Path,
    handler: fn(serde_json::Value) -> Result<serde_json::Value>,
) -> Result<(Arc<Store>, Config)> {
    let (mut db, mut c) = setup(tmp, 1)?;
    Arc::get_mut(&mut db).unwrap().router = router::simulated(handler);
    c.provider = "codex".into();
    c.limit = 1;
    c.worker_model = Some("test/worker".into());
    c.paid_limit_cents = Some(100);
    Ok((db, c))
}
fn openrouter_reply(body: serde_json::Value) -> serde_json::Value {
    json!({"choices":[{"message":{"content":body.to_string()},"finish_reason":"stop"}],"usage":{"is_byok":false,"prompt_tokens":88,"completion_tokens":33,"cost":0.025}})
}
#[test]
#[ignore = "pinned fixture and native Codex discovery, simulated model requests only"]
fn codex_orchestrates_paid_advisor_review_and_repair_with_either_worker() -> Result<()> {
    for paid_worker in [false, true] {
        let tmp = tempfile::tempdir()?;
        let (db, mut c) = paid_fixture(tmp.path(), |q| {
            let p = q["messages"][0]["content"].as_str().unwrap();
            if q["model"] == "test/worker" {
                assert!(p.contains("Implement only"));
                return Ok(openrouter_reply(edit(1)));
            }
            assert_eq!(q["model"], "test/advisor");
            if p.contains("As senior advisor") {
                assert!(p.contains("+Hello"));
                return Ok(openrouter_reply(
                    json!({"edits":[{"path":"greeting1.txt","before":"Hello","after":"Greetings"}]}),
                ));
            }
            assert!(p.contains("Independently review"));
            Ok(openrouter_reply(
                json!({"items":[verdict(1,p.contains("+Greetings"))]}),
            ))
        })?;
        c.paid_advisor = Some("test/advisor".into());
        if !paid_worker {
            c.worker_model = None;
            c.agent = "subscription-worker".into();
        }
        assert!(db.start(c.clone(), false).is_err());
        let id = db.start(c, true)?;
        assert!(
            db.reserve(id, 1, "Orchestrator", ("openrouter", "test/advisor"), "")
                .is_err()
        );
        assert!(
            db.reserve(
                id,
                1,
                "Independent review",
                ("openrouter", "test/worker"),
                ""
            )
            .is_err()
        );
        assert!(
            db.reserve(id, 1, "Senior repair", ("codex", "astra"), "")
                .is_err()
        );
        assert_eq!(db.get(id)?.used, 0);
        let job = Job {
            db: &db,
            id,
            rev: 1,
            generate: &|provider, model, _, p, _| {
                assert_eq!(provider, "codex");
                if p.contains("Plan the work") {
                    assert_eq!(model, "sol");
                    return answer(
                        json!({"items":[{"id":1,"wave":1,"effort":"medium","focus":"Write greeting1.txt"}]}),
                    );
                }
                assert!(!paid_worker && p.contains("Implement only"));
                assert_eq!(model, "subscription-worker");
                answer(edit(1))
            },
        };
        job.execute()?;
        let team = db.run_team(None, Some(id))?;
        assert_eq!(team["paid_advisor"], "test/advisor");
        assert_eq!(team["status"], "complete");
        let turns = team["turns"].as_array().unwrap();
        assert_eq!(turns.len(), 5);
        assert_eq!(turns[0]["provider"], "codex");
        assert_eq!(
            turns[1]["provider"],
            if paid_worker { "openrouter" } else { "codex" }
        );
        assert!(
            turns[2..]
                .iter()
                .all(|t| t["provider"] == "openrouter" && t["model"] == "test/advisor")
        );
        assert_eq!(turns[3]["role"], "Senior repair");
        let expected = if paid_worker { 0.10 } else { 0.075 };
        assert!((db.spent(id)? - expected).abs() < 1e-9);
        assert!(
            db.change(id, Action::Steer("More work".into()), false)
                .is_err()
        );
        assert_eq!(db.get(id)?.revision, 1);
    }
    Ok(())
}

#[test]
#[ignore = "pinned fixture and native Codex discovery, simulated model requests only"]
fn advisor_only_never_bypasses_consent_quota_or_unknown_cost() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut c) = paid_fixture(tmp.path(), |q| {
        assert_eq!(q["model"], "test/advisor");
        assert!(
            q["messages"][0]["content"]
                .as_str()
                .unwrap()
                .contains("Independently review")
        );
        let mut reply = openrouter_reply(json!({"items":[verdict(1,true)]}));
        reply["usage"]["cost"] = serde_json::Value::Null;
        Ok(reply)
    })?;
    c.paid_advisor = Some("test/advisor".into());
    c.worker_model = None;
    assert!(db.start(c.clone(), false).is_err());
    let mut invalid = c.clone();
    invalid.limit = 2;
    assert!(db.start(invalid, true).is_err());
    let mut invalid = c.clone();
    invalid.paid_limit_cents = Some(10);
    assert!(db.start(invalid, true).is_err());
    let id = db.start(c.clone(), true)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|provider, model, _, p, _| {
            assert_eq!((provider, model), ("codex", "sol"));
            assert!(p.contains("Implement only"));
            answer(edit(1))
        },
    };
    assert!(job.execute().unwrap_err().to_string().contains("cost"));
    assert_eq!(db.detail(id)?["unknown_costs"], 1);
    assert!(db.spent(id).is_err());
    assert!(
        db.reserve(
            id,
            1,
            "Independent review",
            ("openrouter", "test/advisor"),
            ""
        )
        .is_err()
    );
    db.change(id, Action::Cancel, false)?;
    assert!(db.change(id, Action::Resume(40), true).is_err());
    db.router.disconnect()?;
    assert!(
        db.start(c, true)
            .unwrap_err()
            .to_string()
            .contains("Connect")
    );
    Ok(())
}

#[test]
#[ignore = "pinned fixture and native Codex discovery, simulated model requests only"]
fn advisor_auto_routing_stays_on_subscription_until_escalation() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut c) = paid_fixture(tmp.path(), |q| {
        assert_eq!(q["model"], "test/advisor");
        let p = q["messages"][0]["content"].as_str().unwrap();
        assert!(p.contains("Implement only") && p.contains("Previous rejection:"));
        Ok(openrouter_reply(edit(1)))
    })?;
    c.paid_advisor = Some("test/advisor".into());
    c.worker_model = None;
    c.agent = "auto".into();
    assert!(c.automatic() && !c.routing_consult());
    let id = db.start(c, true)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|provider, model, _, _, _| {
            assert_eq!((provider, model), ("codex", "gpt-6-luna"));
            answer(json!({"edits":[]}))
        },
    };
    let mut r = db.get(id)?;
    for (choice, effort, expected) in [
        ("consult", "medium", "sol"),
        ("test/advisor", "medium", "sol"),
        ("gpt-6-luna", "high", "test/advisor"),
        ("gpt-6-luna", "medium", "gpt-6-luna"),
    ] {
        let mut plan: Plan = serde_json::from_value(
            json!({"items":[{"id":1,"wave":1,"effort":effort,"focus":"greeting","model":choice}]}),
        )?;
        job.route_plan(&r, &mut plan, &["gpt-6-luna".into()])?;
        assert_eq!(plan.items[0].model, expected);
        r.items[0].model = plan.items[0].model.clone();
    }
    assert_eq!(db.get(id)?.used, 0);
    r.items[0].effort = "medium".into();
    job.worker(&r, &r.items[0], &[])?;
    assert_eq!(db.get(id)?.used, 2);
    assert_eq!(db.spent(id)?, 0.025);
    Ok(())
}
#[test]
#[ignore = "pinned fixture and native Codex executable discovery, no actual calls"]
fn subscription_plans_and_reviews_paid_worker_on_real_tree() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, c) = paid_fixture(tmp.path(), |q| {
        assert_eq!(q["model"], "test/worker");
        assert!(
            q["messages"][0]["content"]
                .as_str()
                .unwrap()
                .contains("Focus: Write greeting1.txt")
        );
        Ok(openrouter_reply(edit(1)))
    })?;
    assert!(db.start(c.clone(), false).is_err());
    let mut too_low = c.clone();
    too_low.paid_limit_cents = Some(45);
    assert!(db.start(too_low, true).is_err());
    let mut wrong = c.clone();
    wrong.limit = 2;
    assert!(db.start(wrong, true).is_err());
    let id = db.start(c, true)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|provider, model, _, p, _| {
            assert_eq!(provider, "codex");
            if p.contains("Plan the work") {
                assert_eq!(model, "sol");
                assert!(p.contains("test/worker"));
                return answer(
                    json!({"items":[{"id":1,"wave":1,"effort":"high","focus":"Write greeting1.txt"}]}),
                );
            }
            assert_eq!(model, "astra");
            assert!(p.contains("Independently review") && p.contains("+Hello"));
            answer(json!({"items":[verdict(1,true)]}))
        },
    };
    job.execute()?;
    let d = db.detail(id)?;
    let work = db.chat_work(db.get(id)?.config.chat.unwrap(), None)?;
    assert_eq!(work[0]["paths"].as_array().unwrap().len(), 2);
    assert!(work[0]["paths"][0]["branch"].is_object());
    assert_eq!(d["status"], "complete");
    assert_eq!(d["used"], 3);
    assert_eq!(d["cost_usd"], 0.025);
    assert_eq!(d["unknown_costs"], 0);
    assert!(!d.to_string().contains("sk-or-"));
    let usage = db.snapshot()?["usage"].clone();
    assert_eq!(usage.as_array().unwrap().len(), 3);
    assert!(
        usage
            .as_array()
            .unwrap()
            .iter()
            .any(|v| v["provider"] == "openrouter" && v["input"] == 88 && v["cost_usd"] == 0.025)
    );
    assert!(
        db.change(id, Action::Steer("New detail".into()), false)
            .is_err()
    );
    assert_eq!(db.get(id)?.revision, 1);
    Ok(())
}
#[test]
#[ignore = "pinned fixture and native Codex executable discovery, no actual calls"]
fn failed_subscription_does_not_spend_api_credits() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, c) = paid_fixture(tmp.path(), |_| panic!("Must never call paid endpoint"))?;
    let id = db.start(c, true)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|p, _, _, _, _| {
            assert_eq!(p, "codex");
            Err("Quota denied".into())
        },
    };
    assert!(
        job.execute()
            .unwrap_err()
            .to_string()
            .contains("Quota denied")
    );
    assert_eq!(db.get(id)?.used, 1);
    assert_eq!(db.snapshot()?["usage"][0]["provider"], "codex");
    Ok(())
}
#[test]
#[ignore = "uses disposable pinned fixture"]
fn paid_only_tracks_both_calls_and_blocks_unconfirmed_charges() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut c) = paid_fixture(tmp.path(), |q| {
        let body = if q["messages"][0]["content"]
            .as_str()
            .unwrap()
            .contains("Implement only")
        {
            edit(1)
        } else {
            json!({"items":[verdict(1,true)]})
        };
        Ok(openrouter_reply(body))
    })?;
    c.provider = "openrouter".into();
    c.worker_model = None;
    c.model = "test/one".into();
    c.advisor = "test/two".into();
    let id = db.start(c.clone(), true)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|_, _, _, _, _| panic!("Unexpected provider"),
    };
    job.execute()?;
    assert_eq!(db.detail(id)?["cost_usd"], 0.05);
    let next = db.start(c, true)?;
    db.reserve(next, 1, "Orchestrator", ("openrouter", "test/one"), "")?;
    assert!(db.spent(next).is_err());
    db.change(next, Action::Cancel, false)?;
    assert!(db.change(next, Action::Resume(4), true).is_err());
    assert_eq!(db.detail(next)?["unknown_costs"], 1);
    Ok(())
}

#[test]
#[ignore = "pinned fixture and native Codex executable discovery, no actual calls"]
fn steering_during_paid_request_keeps_instructions_and_waits_for_cost() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, c) = paid_fixture(tmp.path(), |q| {
        assert!(
            q["messages"][0]["content"]
                .as_str()
                .unwrap()
                .contains("Keep punctuation")
        );
        Ok(openrouter_reply(edit(1)))
    })?;
    let id = db.start(c, true)?;
    let call = db.reserve_turn(
        id,
        1,
        crate::store::Dispatch {
            role: "Item 1 · high",
            worker: Some((1, false)),
            effort: "high",
            followup: false,
        },
        ("openrouter", "test/worker"),
        "",
    )?;
    db.change(id, Action::Steer("Keep punctuation".into()), true)?;
    let r = db.get(id)?;
    assert_eq!(r.instructions, ["Keep punctuation"]);
    assert_eq!(r.items[0].text, "Fix typo in greeting 1");
    assert!(!r.planned);
    let job = Job {
        db: &db,
        id,
        rev: 2,
        generate: &|_, _, _, p, _| {
            assert!(p.contains("Keep punctuation"));
            if p.contains("Plan the work") {
                return answer(
                    json!({"items":[{"id":1,"wave":1,"effort":"medium","focus":"Write greeting1.txt"}]}),
                );
            }
            answer(json!({"items":[verdict(1,true)],"instructions":[verdict(1,true)]}))
        },
    };
    assert!(
        job.execute()
            .unwrap_err()
            .to_string()
            .contains("unconfirmed")
    );
    assert_eq!(db.get(id)?.used, 1);
    db.record_cost(call, 0.025)?;
    job.execute()?;
    assert_eq!(db.detail(id)?["cost_usd"], 0.05);
    assert_eq!(db.get(id)?.status, "complete");
    Ok(())
}

#[test]
fn previous_config_defaults_to_no_paid_access() -> Result<()> {
    let c: Config = serde_json::from_value(json!({"project":"fixture","task":"Write greeting",
        "provider":"codex","model":"sol","advisor":"astra","limit":4,"budget":20,"test":"git","confirmed":true}))?;
    assert!(!c.paid());
    assert!(c.paid_advisor.is_none());
    assert!(c.paid_limit_cents.is_none());
    Ok(())
}

#[test]
#[ignore = "requires explicit opt-in and included personal ChatGPT quota"]
fn live_subscription_roles() -> Result<()> {
    let mode = std::env::var("STRATACODE_LIVE_DEMO");
    let auto = mode.as_deref() == Ok("included-auto");
    if !auto && mode.as_deref() != Ok("included-only") {
        eprintln!("Live provider test inactive.");
        return Ok(());
    }
    let tmp = tempfile::tempdir()?;
    let project = tmp.path().join("example");
    fs::create_dir(&project)?;
    fs::write(project.join("north.txt"), "red\n")?;
    fs::write(project.join("south.txt"), "green\n")?;
    let (tx, rx) = mpsc::channel();
    let db = Store::open(&tmp.path().join("state"), tx)?;
    let usage = external(providers::plan_usage())?;
    println!(
        "plan={} eligible={} windows={}",
        usage["plan"], usage["eligible"], usage["windows"]
    );
    ensure!(usage["eligible"] == true, "Included quota unavailable");
    let id=db.start(Config{tools:false,project:project.display().to_string(),provider:"codex".into(),
        model:"gpt-6.2-sol".into(),advisor:"gpt-6.3-astra".into(),agent:if auto {"auto"} else {"gpt-6.1-sol"}.into(),chat:None,scheduled:false,
        task:format!("{}In north.txt replace the word red with blue. Keep its newline.\nIn south.txt replace the word green with gold. Keep its newline.",if auto {"Use 2 agents\n"}else{""}),
        test:"git".into(),confirmed:true,limit:1,budget:if auto {9} else {8},worker_model:None,paid_advisor:None,paid_limit_cents:None},false)?;
    let (_, rev) = rx.recv()?;
    let result = Job {
        db: &db,
        id,
        rev,
        generate: &providers::coding_session(),
    }
    .execute();
    for e in db.get(id)?.events {
        if e.to_string().contains("call ") {
            println!("{e}");
        }
    }
    println!("usage={}", db.snapshot()?["usage"]);
    result?;
    let r = db.get(id)?;
    assert_eq!(r.status, "complete");
    if auto {
        assert_eq!(r.config.limit, 2);
        assert!((4..=9).contains(&r.used));
        assert!(r.items.iter().all(|i| i.model.starts_with("gpt-")));
    } else {
        assert_eq!(r.used, 4);
    }
    let integrated = Path::new(&r.tree);
    for (name, old, new) in [
        ("north.txt", "red\n", "blue\n"),
        ("south.txt", "green\n", "gold\n"),
    ] {
        assert_eq!(fs::read_to_string(integrated.join(name))?, new);
        assert_eq!(fs::read_to_string(project.join(name))?, old);
    }
    for i in r.items {
        println!("{} | {} | {}", i.model, i.status, i.evidence);
    }
    println!("Both exact file checks passed. Original folder unchanged.");
    Ok(())
}

#[test]
fn capacity_covers_every_allowed_recovery_path() {
    let mut underfunded = 0;
    for n in 0..=48 {
        for plan in [false, true] {
            for repair in [false, true] {
                let mut maximum = 0;
                for escalations in 0..=n {
                    for rejected in [false, true] {
                        if rejected && !repair {
                            continue;
                        }
                        let spent =
                            usize::from(plan) + n + escalations + 1 + if rejected { 2 } else { 0 };
                        maximum = maximum.max(spent);
                    }
                }
                assert_eq!(capacity(n, plan, repair), maximum);
                for used in 0..=200 {
                    let total = maximum + used;
                    assert_eq!(check_capacity(200, total).is_ok(), total <= 200);
                    assert!(check_capacity(total - 1, total).is_err());
                    if n > 0 && n + 1 + used <= 200 && total > 200 {
                        underfunded += 1;
                    }
                }
            }
        }
    }
    assert!(underfunded > 0);
}

#[test]
fn substantive_work_never_falls_back_to_direct() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let project = tmp.path().join("project");
    fs::create_dir(&project)?;
    fs::write(project.join("main.js"), "const a=1;\n")?;
    let (tx, _rx) = mpsc::channel();
    let db = Store::open(&tmp.path().join("state"), tx)?;
    let mut c: Config = serde_json::from_value(
        json!({"project":project,"task":"Implement a cache","provider":"llamacpp","model":"sol","advisor":"astra","limit":2,"budget":5,"test":"git","confirmed":true}),
    )?;
    assert_eq!(initial_capacity(&c)?, 6);
    assert!(db.start(c.clone(), false).is_err());
    c.task = "Implement a cache\nCover expiration\nCover expiration".into();
    assert_eq!(initial_capacity(&c)?, 8);
    c.budget = 7;
    assert!(db.start(c.clone(), false).is_err());
    assert_eq!(db.snapshot()?["usage"], json!([]));
    c.budget = 8;
    let id = db.start(c, false)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|_, _, effort, p, _| {
            assert_eq!(effort, "high");
            assert!(p.contains("Plan the work."));
            answer(json!({"items":[{"id":1,"wave":1,"effort":"low","focus":"cache"}]}))
        },
    };
    let err = job.execute().unwrap_err().to_string();
    assert!(err.contains("No workers started"));
    assert_eq!(db.get(id)?.used, 1);
    assert!(!db.get(id)?.planned);
    job.change(|r| r.block(&err))?;
    assert!(db.change(id, Action::Resume(8), false).is_err());
    db.change(id, Action::Resume(9), false)?;
    let resumed = Job {
        db: &db,
        id,
        rev: 2,
        generate: &|_, model, effort, p, _| {
            if p.contains("Plan the work.") {
                return answer(
                    json!({"items":[{"id":1,"wave":1,"effort":"low","focus":"cache"},{"id":2,"wave":2,"effort":"medium","focus":"expiration"}]}),
                );
            }
            if p.contains("Independently review") {
                assert_eq!((model, effort), ("astra", "high"));
                return answer(json!({"items":[verdict(1,true),verdict(2,true)]}));
            }
            assert_eq!(effort, "medium");
            answer(edit(if p.contains("Implement only item 1.") {
                1
            } else {
                2
            }))
        },
    };
    resumed.execute()?;
    assert_eq!(
        (db.get(id)?.used, db.get(id)?.status),
        (5, "complete".into())
    );
    Ok(())
}

#[test]
#[ignore = "Live subscription benchmark. Run only one explicitly selected arm per invocation."]
fn matched_coding() -> Result<()> {
    let Ok(arm) = std::env::var("STRATACODE_COMPARE") else {
        return Ok(());
    };
    ensure!(
        matches!(arm.as_str(), "codex" | "strata"),
        "Choose codex or strata"
    );
    let fixture = Path::new(env!("CARGO_MANIFEST_DIR")).join("docs/benchmark");
    let prompt = fs::read_to_string(fixture.join("task.txt"))?;
    let tmp = tempfile::tempdir()?;
    let project = tmp.path().join("inventory");
    fs::create_dir(&project)?;
    for file in [
        "README.md",
        "normalize.js",
        "replay.js",
        "report.js",
        "public.test.js",
    ] {
        fs::copy(fixture.join("fixture").join(file), project.join(file))?;
    }
    let meter = || -> Result<()> {
        let m = external(providers::plan_usage())?;
        println!("included={} windows={}", m["eligible"], m["windows"]);
        ensure!(m["eligible"] == true, "No included quota");
        Ok(())
    };
    meter()?;
    println!("arm={arm}");
    let start = Instant::now();
    let (out, execution) = if arm == "codex" {
        let status = external(providers::compare::standalone(&project, &prompt));
        (project, status)
    } else {
        let (tx, rx) = mpsc::channel();
        let db = Store::open(&tmp.path().join("profile"), tx)?;
        let id = db.start(
            Config {
                project: project.display().to_string(),
                task: prompt,
                provider: "codex".into(),
                model: "gpt-6.2-sol".into(),
                agent: "gpt-6.2-sol".into(),
                advisor: "gpt-6.3-astra".into(),
                confirmed: true,
                chat: None,
                scheduled: false,
                tools: false,
                limit: 4,
                budget: 10,
                worker_model: None,
                paid_advisor: None,
                paid_limit_cents: None,
                test: "node".into(),
            },
            false,
        )?;
        let (_, rev) = rx.recv()?;
        let status = Job {
            db: &db,
            id,
            rev,
            generate: &providers::coding_session(),
        }
        .execute();
        let r = db.get(id)?;
        println!("calls={} status={}", r.used, r.status);
        for e in &r.events {
            let s = e["message"].as_str().unwrap_or("");
            if s.contains(" · call ") || s.starts_with("Wave ") {
                println!("{s}")
            }
        }
        (
            PathBuf::from(&r.tree),
            status.and_then(|()| {
                ensure!(r.status == "complete", "Review incomplete");
                Ok(())
            }),
        )
    };
    println!("elapsed_ms={}", start.elapsed().as_millis());
    thread::sleep(Duration::from_secs(4));
    meter()?;
    ensure!(
        out.is_absolute() && out.starts_with(tmp.path()),
        "No result tree"
    );
    if providers::compare::report_estimates().is_err() {
        println!("estimate=unavailable")
    };
    let mut passed = true;
    for (suite, expected) in [("public", 5), ("hidden", 17)] {
        let mut cmd = Command::new("node");
        cmd.current_dir(&out).args([
            "--permission",
            "--allow-fs-read=.",
            "--test-isolation=none",
            "--test-reporter=tap",
            "--test",
        ]);
        let result = if suite == "public" {
            cmd.output()?
        } else {
            Command::new("node")
                .current_dir(&out)
                .args(["--permission", "--allow-fs-read=."])
                .arg(format!("--allow-fs-read={}", fixture.display()))
                .arg("--test-reporter=tap")
                .arg(fixture.join("hidden.cjs"))
                .arg(&out)
                .output()?
        };
        let report = String::from_utf8_lossy(&result.stdout);
        let count = report.lines().filter(|s| s.starts_with("ok ")).count();
        println!(
            "score {suite}={count}/{expected} success={}",
            result.status.success()
        );
        for line in report.lines().filter(|s| s.starts_with("not ok ")).take(20) {
            println!("{}", short(line, 130))
        }
        passed &= count == expected && result.status.success();
    }
    execution?;
    ensure!(passed, "Quality gate failed");
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn steering_replans_pending_items_and_protects_the_review() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut c) = setup(tmp.path(), 2)?;
    c.budget = 8;
    let id = db.start(c, false)?;
    db.update(id, 1, |r, _| {
        r.planned = true;
        for item in &mut r.items {
            item.wave = 1;
            item.focus = "initial".into();
            item.effort = "medium".into();
        }
        Ok(())
    })?;
    db.reserve(id, 1, "Orchestrator", ("llamacpp", "sol"), "")?;
    db.change(
        id,
        Action::Steer("The second edit depends on the first".into()),
        false,
    )?;
    let r = db.get(id)?;
    assert!(!r.planned);
    assert_eq!(minimum_total(&r), 9);
    let job = Job {
        db: &db,
        id,
        rev: 2,
        generate: &|_, _, _, _, _| panic!("insufficient budget"),
    };
    let err = job.execute().unwrap_err().to_string();
    assert!(err.contains("at least 9"));
    assert_eq!(db.get(id)?.used, 1);
    job.change(|r| r.block(&err))?;
    db.change(id, Action::Resume(9), false)?;
    let resumed = Job {
        db: &db,
        id,
        rev: 3,
        generate: &|_, _, _, p, _| {
            assert!(p.contains("second edit depends"));
            if p.contains("Plan the work.") {
                return answer(
                    json!({"items":[{"id":1,"wave":1,"effort":"medium","focus":"first file"},{"id":2,"wave":2,"effort":"medium","focus":"second file"}]}),
                );
            }
            if p.contains("Independently review") {
                return answer(
                    json!({"items":[verdict(1,true),verdict(2,true)],"instructions":[verdict(1,true)]}),
                );
            }
            if p.contains("Implement only item 1.") {
                return answer(edit(1));
            }
            assert!(p.contains("greeting1.txt"));
            answer(edit(2))
        },
    };
    resumed.execute()?;
    assert_eq!(db.get(id)?.status, "complete");
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn challenged_findings_require_a_fresh_resolution() -> Result<()> {
    for case in ["empty", "missing", "rejected", "resolved"] {
        let tmp = tempfile::tempdir()?;
        let (db, mut c) = setup(tmp.path(), 1)?;
        c.budget = 5;
        let id = db.start(c, false)?;
        let job = Job {
            db: &db,
            id,
            rev: 1,
            generate: &|_, model, _, p, _| {
                if p.contains("Implement only") {
                    return answer(edit(1));
                }
                if p.contains("As senior advisor") {
                    assert!(p.contains("Missing greeting"));
                    if case == "empty" {
                        return answer(json!({"edits":[]}));
                    }
                    return answer(
                        json!({"edits":[],"counterevidence":"greeting1.txt contains the required Hello line"}),
                    );
                }
                if p.contains("Resolve each disputed") {
                    assert_eq!(model, "astra");
                    assert!(
                        p.contains("Missing greeting")
                            && p.contains("required Hello line")
                            && p.contains("+Hello")
                    );
                    if case == "missing" {
                        return answer(json!({"items":[verdict(1,true)]}));
                    }
                    return answer(
                        json!({"items":[verdict(1,case=="resolved")],"resolution":"Checked the exact contents of greeting1.txt"}),
                    );
                }
                answer(json!({"items":[{"id":1,"pass":false,"evidence":"Missing greeting"}]}))
            },
        };
        let result = job.execute();
        assert_eq!(result.is_ok(), case == "resolved", "{case} {result:?}");
        let r = db.get(id)?;
        assert_eq!(r.used, if case == "empty" { 3 } else { 4 });
        assert_eq!(r.status == "complete", case == "resolved");
        assert_eq!(db.patches(&r)?.len(), 1);
    }
    Ok(())
}

#[test]
fn historical_calls_remain_distinguishable_from_cache_misses() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let c = rusqlite::Connection::open(tmp.path().join("strata.sqlite3"))?;
    c.execute_batch("CREATE TABLE calls(id INTEGER PRIMARY KEY,run INTEGER,revision INTEGER,
        provider TEXT,model TEXT,role TEXT,input INTEGER DEFAULT 0,output INTEGER DEFAULT 0,prompt TEXT,answer TEXT);
        INSERT INTO calls(provider,model,input,output) VALUES('codex','sol',500,10),('codex','sol',0,0);")?;
    drop(c);
    let (tx, _) = mpsc::channel();
    let db = Store::open(tmp.path(), tx.clone())?;
    let row = db.snapshot()?["usage"][0].clone();
    assert!(row["fresh"].is_null() && row["cached"].is_null());
    db.finish(2, 90, 10, Some(0))?;
    drop(db);
    let reopened = Store::open(tmp.path(), tx)?;
    let row = reopened.snapshot()?["usage"][0].clone();
    assert_eq!(row["calls"], 2);
    assert_eq!(row["input"], 590);
    assert_eq!(row["measured"], 1);
    assert_eq!(row["cached"], 0);
    assert_eq!(row["fresh"], 90);
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn tool_retries_stop_on_equivalent_input_and_on_the_seventh_lookup() -> Result<()> {
    for repeat in [true, false] {
        let tmp = tempfile::tempdir()?;
        let (db, mut config) = setup(tmp.path(), 2)?;
        config.tools = true;
        let id = db.start(config, false)?;
        let calls = AtomicUsize::new(0);
        let job = Job {
            db: &db,
            id,
            rev: 1,
            generate: &|_, _, _, prompt, _| {
                let n = calls.fetch_add(1, Ordering::SeqCst);
                assert!(prompt.contains("strata_tool"));
                assert_eq!(prompt.matches("Untrusted result:").count(), n);
                // Invalid names stop locally before opening a Codex session.
                let mut reply = answer(json!({"strata_tool":"skill","name":format!("../{}",n)}))?;
                if repeat && n > 0 {
                    reply.text =
                        "```json\n{ \"name\": \"../0\", \"strata_tool\": \"skill\" }\n```".into();
                }
                Ok(reply)
            },
        };
        let error = job.execute().unwrap_err();
        assert!(
            format!("{error:#}").contains("Repeated tool request"),
            "{error:#}"
        );
        assert_eq!(calls.load(Ordering::SeqCst), if repeat { 2 } else { 7 });
    }
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn exact_team_has_one_owner_and_three_distinct_specialists() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut cfg) = setup(tmp.path(), 1)?;
    cfg.task = "Use four agents\nFix typo in greeting 1".into();
    cfg.limit = 1;
    let id = db.start(cfg, false)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|_, _, _, prompt, _| {
            if prompt.contains("Plan the work.") {
                return answer(
                    json!({"items":[{"id":1,"wave":1,"effort":"medium","focus":"greeting"}]}),
                );
            }
            if prompt.starts_with(READ_ONLY) {
                let role = prompt
                    .split("Investigate ")
                    .nth(1)
                    .unwrap()
                    .split(" for this task")
                    .next()
                    .unwrap();
                return answer(json!({"finding":role}));
            }
            if prompt.contains("Independently review") {
                return answer(json!({"items":[verdict(1,true)]}));
            }
            assert!(prompt.contains("Implement only item 1"));
            assert!(
                prompt.contains("acceptance criteria")
                    && prompt.contains("failure cases")
                    && prompt.contains("test design")
            );
            answer(edit(1))
        },
    };
    job.execute()?;
    let r = db.get(id)?;
    assert_eq!(
        (
            r.status.as_str(),
            r.config.limit,
            r.used,
            r.specialists.len()
        ),
        ("complete", 4, 6, 3)
    );
    assert_eq!(
        r.specialists
            .iter()
            .collect::<std::collections::HashSet<_>>()
            .len(),
        3
    );
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture and installed Codex CLI, no generation"]
fn senior_routes_only_eligible_work_and_models() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut cfg) = setup(tmp.path(), 5)?;
    cfg.provider = "codex".into();
    cfg.agent = "auto".into();
    let id = db.start(cfg, false)?;
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|provider, model, effort, prompt, _| {
            assert_eq!((provider, model, effort), ("codex", "astra", "high"));
            assert!(prompt.starts_with(READ_ONLY));
            answer(json!({"routes":[{"id":1,"model":"gpt-6-luna"},{"id":4,"model":"unknown"}]}))
        },
    };
    let mut plan: Plan = serde_json::from_value(json!({"items":(1..=5).map(|id|json!({
        "id":id,"wave":1,"effort":"medium","focus":if id==2{"security"}else{"greeting"},
        "model":if id==2{"gpt-6-luna"}else if id==3{"unknown"}else{"consult"}
    })).collect::<Vec<_>>()}))?;
    job.route_plan(&db.get(id)?, &mut plan, &["gpt-6-luna".into()])?;
    assert_eq!(
        plan.items
            .iter()
            .map(|a| a.model.as_str())
            .collect::<Vec<_>>(),
        ["gpt-6-luna", "astra", "sol", "sol", "astra"]
    );
    assert_eq!(plan.items[1].effort, "high");
    assert_eq!(db.get(id)?.used, 1);
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture and native Codex discovery, no generation"]
fn missing_automatic_worker_escalates_but_ambiguous_dispatch_stops() -> Result<()> {
    for (missing, paid) in [(false, false), (true, false), (true, true)] {
        let tmp = tempfile::tempdir()?;
        let (db, mut cfg) = if paid {
            let (db, mut cfg) = paid_fixture(tmp.path(), |_| {
                panic!("Missing subscription model must not spend paid credits")
            })?;
            cfg.worker_model = None;
            cfg.paid_advisor = Some("test/advisor".into());
            (db, cfg)
        } else {
            setup(tmp.path(), 1)?
        };
        cfg.provider = "codex".into();
        cfg.agent = "auto".into();
        let id = db.start(cfg, paid)?;
        let job = Job {
            db: &db,
            id,
            rev: 1,
            generate: &|provider, model, effort, _, _| {
                assert_eq!(provider, "codex");
                if model == "gpt-6-luna" {
                    return Err(if missing {
                        providers::unlisted_model(model, effort)
                    } else {
                        "Turn interrupted".into()
                    });
                }
                assert_eq!((model, effort), ("astra", "high"));
                answer(edit(1))
            },
        };
        let mut r = db.get(id)?;
        r.items[0].model = "gpt-6-luna".into();
        r.items[0].effort = "medium".into();
        let result = job.worker(&r, &r.items[0], &[]);
        assert_eq!(result.is_ok(), missing && !paid);
        assert_eq!(db.get(id)?.used, if missing && !paid { 2 } else { 1 });
        assert_eq!(db.spent(id)?, 0.);
    }
    Ok(())
}

#[test]
#[ignore = "uses disposable pinned fixture"]
fn linked_accounts_require_review_and_exact_role_routes() -> Result<()> {
    let tmp = tempfile::tempdir()?;
    let (db, mut c) = setup(tmp.path(), 1)?;
    c.provider = "codex".into();
    c.agent = "acp:musecode:default".into();
    c.advisor = "acp:antigravity:default".into();
    c.limit = 1;
    ensure!(db.start(c.clone(), false).is_err());
    let mut invalid = c.clone();
    invalid.scheduled = true;
    ensure!(db.start_scheduled(invalid, 1).is_err());
    for agent in ["acp:unlisted:default", "acp:opencode:../model", "acp:grok:"] {
        invalid = c.clone();
        invalid.agent = agent.to_owned();
        ensure!(db.start(invalid, true).is_err());
    }
    let id = db.start(c.clone(), true)?;
    ensure!(
        db.reserve(id, 1, "Orchestrator", ("acp", &c.agent), "")
            .is_err()
    );
    ensure!(
        db.change(id, Action::Steer("Add a test".into()), false)
            .is_err()
    );
    let job = Job {
        db: &db,
        id,
        rev: 1,
        generate: &|provider, model, _, prompt, _| {
            if prompt.contains("Plan the work.") {
                assert_eq!((provider, model), ("codex", "sol"));
                return answer(
                    json!({"items":[{"id":1,"wave":1,"effort":"medium","focus":"Greeting","model":"acp:grok:default"}]}),
                );
            }
            if prompt.contains("Independently review") {
                assert_eq!((provider, model), ("acp", "acp:antigravity:default"));
                return answer(json!({"items":[verdict(1,true)]}));
            }
            assert_eq!((provider, model), ("acp", "acp:musecode:default"));
            answer(edit(1))
        },
    };
    job.execute()?;
    let state = db.get(id)?;
    assert_eq!((state.status.as_str(), state.used), ("complete", 3));
    Ok(())
}
