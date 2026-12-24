//! Local, read-only run inspector. Never put prompt bodies in snapshot polling.
use super::*;

impl Store {
    pub fn run_team(&self, chat: Option<i64>, run: Option<i64>) -> Result<Value> {
        self.with(|c| {
            let mut choices = vec![];
            if let Some(id)=chat {
                let mut stmt=c.prepare("SELECT summary FROM runs WHERE json_extract(summary,'$.chat')=? ORDER BY id DESC LIMIT 100")?;
                let mut rows=stmt.query([id])?;
                while let Some(row)=rows.next()? {
                    choices.push(serde_json::from_str::<Value>(&row.get::<_,String>(0)?)?);
                }
            }
            let Some(id)=run.or_else(||choices.first()?.get("id")?.as_i64()) else {
                ensure!(chat.is_some(),"Choose a chat or run.");
                return Ok(Value::Null);
            };
            let r=read(c,id)?;
            ensure!(chat.is_none()||r.config.chat==chat,"This run belongs to another chat.");
            let mut stmt=c.prepare("SELECT c.id,c.revision,c.role,c.model,c.provider,c.input,c.output,c.cached_input,
                    t.at,t.effort,t.item,t.senior,t.ended,c.prompt IS NOT NULL
                FROM calls c LEFT JOIN agent_turns t ON t.call=c.id
                WHERE c.run=? ORDER BY c.id LIMIT 200")?;
            let turns=stmt.query_map([id],|row|{
                let role:String=row.get(2)?;
                let revision:usize=row.get(1)?;
                let at:Option<u64>=row.get(8)?;
                let ended:Option<u64>=row.get(12)?;
                let item=row.get::<_,Option<usize>>(10)?.or_else(||
                    role.strip_prefix("Item ")?.split_whitespace().next()?.parse().ok());
                let state=if at.is_none() {"unavailable"}
                    else if ended.is_some() {"replied"}
                    else if revision!=r.revision {"superseded"}
                    else if !r.active() {"stopped"}
                    else if row.get::<_,bool>(13)? {"waiting"}
                    else {"working"};
                Ok(json!({"call":row.get::<_,i64>(0)?,"revision":revision,"role":role,
                    "model":row.get::<_,String>(3)?,"provider":row.get::<_,String>(4)?,
                    "input":row.get::<_,u64>(5)?,"output":row.get::<_,u64>(6)?,
                    "cached":row.get::<_,Option<u64>>(7)?,"at":at,"ended":ended,
                    "effort":row.get::<_,Option<String>>(9)?,"item":item,
                    "senior":row.get::<_,Option<bool>>(11)?,"state":state}))
            })?.collect::<rusqlite::Result<Vec<_>>>()?;
            let items=r.items.iter().map(|i|json!({"id":i.id,"status":i.status,"text":i.text,
                "focus":i.focus,"wave":i.wave,"effort":i.effort,"model":i.model})).collect::<Vec<_>>();
            Ok(json!({"id":id,"chat":r.config.chat,"title":r.summary()["title"],"status":r.status,
                "revision":r.revision,"runs":choices,"model":r.config.model,"advisor":r.config.advisor,"paid_advisor":r.config.paid_advisor,
                "agent":r.config.worker_model.as_ref().unwrap_or(&r.config.agent),"turns":turns,
                "requested":r.requested_workers,"specialists":r.specialist_target,
                "items":items,"budget":r.config.budget,"error":short(&r.error,1200)}))
        })
    }

    // A single selected exchange only. No account details, transport events or
    // reasoning streams. Past versions never retained automated replies.
    pub fn agent_turn(&self, run: i64, call: i64) -> Result<Value> {
        self.with(|c| {
            c.query_row("SELECT t.request,t.reply,e.activity FROM calls c JOIN agent_turns t ON c.id=t.call LEFT JOIN tool_events e ON e.call=t.call
                         WHERE c.run=? AND c.id=?",params![run,call],|row|{
                Ok(json!({"request":row.get::<_,String>(0)?,"reply":row.get::<_,Option<String>>(1)?,"activity":row.get::<_,Option<String>>(2)?}))
            }).optional()?.ok_or_else(||anyhow!("No saved exchange for this run and call."))
        })
    }
}
