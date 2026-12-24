//! Only the foreground composer can address another chat directly.
//! Generated replies and scheduled turns never call this router.
use super::*;

const HELP: &str = "Use Tell #42: your message or choose a destination in Chat connections.";
fn prefix<'a>(s: &'a str, p: &str) -> Option<&'a str> {
    s.get(..p.len())
        .filter(|v| v.eq_ignore_ascii_case(p))
        .map(|_| s[p.len()..].trim_start())
}

fn parse(input: &str) -> Option<Result<(&str, &str)>> {
    let mut text = input.trim();
    while let Some(rest) = ["can you ", "could you ", "please "]
        .iter()
        .find_map(|p| prefix(text, p))
    {
        text = rest;
    }
    let rest = [
        "tell ",
        "message ",
        "send a message to ",
        "send a note to ",
        "send to ",
    ]
    .iter()
    .find_map(|p| prefix(text, p))?;
    if ["me ", "us ", "me:", "us:"]
        .iter()
        .any(|p| prefix(rest, p).is_some())
    {
        return None;
    }
    let rest = prefix(rest, "the ").unwrap_or(rest);
    let explicit = prefix(rest, "chat ");
    let s = explicit.unwrap_or(rest);
    let split = if let Some(t) = s.strip_prefix('"') {
        t.split_once('"')
    } else if s.starts_with('#') {
        s.split_once(|c: char| c == ':' || c == ',' || c.is_whitespace())
    } else if let Some(body) = prefix(s, "other chat")
        .filter(|_| s.len() == 10 || s.as_bytes().get(10).is_some_and(|b| b" ,:".contains(b)))
    {
        Some(("other chat", body))
    } else {
        let lower = s.to_ascii_lowercase();
        let at = lower.find(" that ");
        let colon = s.find(':');
        match at.into_iter().chain(colon).chain(lower.find(" to ")).min() {
            Some(pos) => Some(s.split_at(pos)),
            None if explicit.is_some() => s.split_once(' '),
            None => None,
        }
    };
    let Some((to, body)) = split else {
        return (explicit.is_some() || s.starts_with(['#', '"'])).then(|| Err(anyhow!(HELP)));
    };
    let body = body.trim_start();
    let body = body
        .strip_prefix([':', ','])
        .map(str::trim_start)
        .or_else(|| prefix(body, "that "))
        .unwrap_or(body);
    Some(if bounded(to, 220) && bounded(body, 4000) {
        Ok((to.trim(), body))
    } else {
        Err(anyhow!(HELP))
    })
}

struct Address {
    id: i64,
    title: String,
    space: String,
}
fn resolve(chats: &[Address], source: Option<i64>, name: &str) -> Result<i64> {
    let mut matches = chats.iter().filter(|c| {
        if let Some(n) = name.strip_prefix('#') {
            return n.parse::<i64>() == Ok(c.id);
        }
        if name.eq_ignore_ascii_case("other chat") {
            return Some(c.id) != source;
        }
        let named = |label: &str| {
            c.title.eq_ignore_ascii_case(label)
                || (!c.space.is_empty()
                    && format!("{} / {}", c.space, c.title).eq_ignore_ascii_case(label))
        };
        named(name)
            || (name.to_ascii_lowercase().ends_with(" chat")
                && named(name[..name.len() - 5].trim_end()))
    });
    let first = matches
        .next()
        .ok_or_else(|| anyhow!("No matching chat. {HELP}"))?;
    ensure!(
        matches.next().is_none(),
        "More than one chat matches. {HELP}"
    );
    ensure!(Some(first.id) != source, "Choose a different chat. {HELP}");
    Ok(first.id)
}
fn insert(c: &Connection, origin: i64, target: i64, text: &str) -> Result<()> {
    ensure!(bounded(text, 4000), "Use 1 to 4,000 characters.");
    ensure!(origin != target, "Choose a different conversation.");
    let title = |id| -> Result<String> {
        c.query_row(
            "SELECT title FROM chats WHERE id=? AND status<>'deleted'",
            [id],
            |r| r.get(0),
        )
        .optional()?
        .ok_or_else(|| anyhow!("Chat no longer exists."))
    };
    let source = title(origin)?;
    let to = title(target)?;
    let stamp = now();
    c.execute(
        "INSERT INTO messages(chat,role,body,model,at) VALUES(?,'contact',?,?,?)",
        params![target, text, format!("From {source} · #{origin}"), stamp],
    )?;
    c.execute(
        "INSERT INTO messages(chat,role,body,model,at) VALUES(?,'receipt',?,?,?)",
        params![
            origin,
            text,
            format!("Delivered to {to} · #{target}"),
            stamp
        ],
    )?;
    c.execute(
        "UPDATE chats SET updated=? WHERE id IN (?,?)",
        params![stamp, origin, target],
    )?;
    Ok(())
}
impl Store {
    pub fn send_note(&self, id: i64, target: i64, text: &str) -> Result<()> {
        self.with(|c| {
            let tx = c.unchecked_transaction()?;
            insert(&tx, id, target, text.trim())?;
            tx.commit()?;
            Ok(())
        })
    }

    pub fn route_note(&self, id: Option<i64>, text: &str, has_photos: bool) -> Result<Option<i64>> {
        let Some(request) = parse(text) else {
            return Ok(None);
        };
        let (name, body) = request?;
        ensure!(
            !has_photos,
            "Direct messages are text only. Remove the photos to send this message."
        );
        self.with(|c|{
            let tx=c.unchecked_transaction()?;
            let choices=tx.prepare("SELECT h.id,h.title,coalesce(s.name,'') FROM chats h LEFT JOIN spaces s ON s.id=h.space WHERE h.status<>'deleted'")?
                .query_map([],|r|Ok(Address{id:r.get(0)?,title:r.get(1)?,space:r.get(2)?}))?.collect::<rusqlite::Result<Vec<_>>>()?;
            let target=resolve(&choices,id,name)?;
            let origin=if let Some(id)=id{id}else{
                tx.execute("INSERT INTO chats(title,updated) VALUES(?,?)",params![short(&format!("Message to {name}"),55),now()])?;
                tx.last_insert_rowid()
            };
            insert(&tx,origin,target,body)?;
            tx.commit()?;
            Ok(Some(origin))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn addresses_never_guess_a_duplicate() -> Result<()> {
        let mut caught = 0;
        for count in 1..=4 {
            for mask in 0..(1 << count) {
                let all: Vec<_> = (0..count)
                    .map(|i| Address {
                        id: i + 1,
                        title: if mask & (1 << i) == 0 { "One" } else { "Two" }.into(),
                        space: format!("P{i}"),
                    })
                    .collect();
                for sender in 0..=count {
                    for name in [
                        "One",
                        "two",
                        "other chat",
                        "#1",
                        "#2",
                        "#3",
                        "#4",
                        "#5",
                        "P0 / One",
                        "missing",
                    ] {
                        let expected: Vec<_> = all
                            .iter()
                            .filter(|c| match name {
                                "other chat" => c.id != sender,
                                "P0 / One" => c.id == 1 && mask & 1 == 0,
                                x if x.starts_with('#') => x == format!("#{}", c.id),
                                _ => name.eq_ignore_ascii_case(&c.title),
                            })
                            .map(|c| c.id)
                            .collect();
                        let result = resolve(&all, Some(sender), name).ok();
                        let want = if expected.len() == 1 && expected[0] != sender {
                            Some(expected[0])
                        } else {
                            None
                        };
                        assert_eq!(result, want);
                        if expected.len() > 1 && expected.first() != Some(&sender) {
                            caught += 1;
                        }
                    }
                }
            }
        }
        assert!(caught > 0);
        Ok(())
    }
    #[test]
    fn direct_text_no_calls_no_loops() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let (tx, _) = mpsc::channel();
        let db = Store::open(dir.path(), tx)?;
        let a = db.create_chat(None, None, "Alice")?;
        let b = db.create_chat(None, None, "Build team")?;
        let send = |from, s: &str| db.route_note(from, s, false);
        assert!(db.route_note(Some(a), "Tell #2: test", true).is_err());
        let (to, _) = parse("Please can you tell the Build team chat that hello").unwrap()?;
        assert_eq!(
            resolve(
                &[Address {
                    id: b,
                    title: "Build team".into(),
                    space: "".into()
                }],
                Some(a),
                to
            )?,
            b
        );
        assert_eq!(
            parse("tell Build team to check this").unwrap()?,
            ("Build team", "to check this")
        );
        for s in [
            "Tell me about this: abc",
            "Here is a quote: Tell #2: hi",
            "Do not tell #2: hi",
        ] {
            assert_eq!(send(Some(a), s)?, None);
        }
        for s in [
            r#"Tell "Build team" hello"#,
            "Please tell #2: hello",
            "Tell the other chat hello",
            "Tell Build team that hello",
            "Can you tell chat #2 hello",
        ] {
            assert_eq!(send(Some(a), s)?, Some(a));
        }
        db.send_note(a, b, "Tell #1: never replay")?;
        assert!(send(Some(a), "Tell #1: self").is_err());
        db.create_chat(None, None, "Build team")?;
        assert!(send(Some(a), "Tell Build team: ambiguous").is_err());
        assert!(send(Some(a), "Tell the other chat: ambiguous").is_err());
        assert!(send(None, "Tell #99: nowhere").is_err());
        assert_eq!(db.snapshot()?["chats"].as_array().unwrap().len(), 3);
        assert_eq!(db.chat_detail(a)?["messages"].as_array().unwrap().len(), 6);
        let messages = db.chat_detail(b)?["messages"].clone();
        assert_eq!(messages[0]["text"], "hello");
        assert_eq!(messages[5]["text"], "Tell #1: never replay");
        assert_eq!(
            db.with(
                |c| Ok(c.query_row("SELECT count(*) FROM calls", [], |r| r.get::<_, u32>(0))?)
            )?,
            0
        );
        Ok(())
    }
}
