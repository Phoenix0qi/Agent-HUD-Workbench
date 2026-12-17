use super::*;

/// Exercise the embedded production resources and the actual HTTP listener.
/// Only the data source and client queues are replaced by synthetic fixtures.
#[test]
#[ignore = "requires Node and Edge on the workbench build machine"]
fn browser_console_interactions() {
    use std::{process::Command, sync::atomic::AtomicUsize};
    let sends = Arc::new(AtomicUsize::new(0));
    let count = sends.clone();
    let dir = tempfile::Builder::new()
        .prefix("hud-preview-")
        .tempdir()
        .unwrap();
    let root = dir.path().to_owned();
    std::fs::write(
        root.join("小结.md"),
        "# 交付小结\n\n| 检查 | 结果 |\n| --- | --- |\n| 样式 | 通过 |\n\n> 上线前复核",
    )
    .unwrap();
    std::fs::write(root.join("report.html"),r#"<style>h1{color:teal}</style><h1>效率周报</h1><p>三项改进已完成</p><script>parent.document.title='bad'</script><img src="https://invalid.example/x"><meta http-equiv="refresh" content="0;url=https://invalid.example/"><a href="https://invalid.example/">隐藏导航</a><iframe src="/"></iframe><input onfocus="alert(1)"><form action="/send"></form>"#).unwrap();
    std::fs::write(
        root.join("sample.png"),
        include_bytes!("../../../../packages/hud/src/assets/chatgpt.png"),
    )
    .unwrap();
    let now = chrono::Utc::now();
    let server=Desk::local(FILES,Arc::new(move|op,args,_|{

   let mut rows=vec![];
   let names=["分析项目中的新增需求与后续迭代计划 · 确认改动范围、依赖与验证流程","复核实验数据","补充模型对比图","验证移动端布局","汇总上周进展","整理发布说明"];
   for i in 0..125{
     let source=["codex","deepseek","claude","antigravity"][i%4];
     let title=if i==124{"分析 Agent HUD 桌面与 Android 方案"}else{names[i%6]};
     rows.push(json!({"id":format!("desk-{i}"),"source":source,"modelName":if i%4==0{"GPT-5"}else{"Assistant"},"title":title,
        "project":if i%3==0{"p1"}else{"p2"},"state":(["running","waiting","idle"][i%3]),"tokens":1450138-i,
        "lastMessageAt":now-chrono::Duration::minutes(i as i64*15)}));
   }
   rows[0]["childCount"]=json!(2);
   match op{
     "children"=>{
       let (_,q)=read_request(op,&args)?.unwrap();
       let id=q["parentId"].as_str().unwrap();
       let mut kids=if id=="desk-0"{vec![
            json!({"id":"w1","parentId":id,"childCount":1,"source":"codex","title":"整理交互问题","tokens":23011,"state":"running"}),
            json!({"id":"w2","parentId":id,"source":"codex","title":"检查文档","tokens":9011,"state":"idle","liveFacts":{"outcome":"completed"}})
       ]}else{vec![json!({"id":"w3","parentId":id,"source":"codex","title":"核对窄屏导航","tokens":4120,"state":"waiting"})]};
       kids.push(json!({"id":"desk-0","parentId":id,"source":"codex","title":"循环引用"}));
       kids.push(json!({"id":"other","parentId":id,"source":"claude","title":"错误来源"}));
       Ok(project(op,json!({"items":kids,"total":kids.len()-2})))
     }
     "sessions"=>{
       let (_,q)=read_request(op,&args)?.unwrap();
       rows.retain(|v|{
        (v["id"]!="desk-124" || q["scope"]=="all") &&
        ["state","project","source"].iter().all(|k|q[*k].is_null()||q[*k]==v[*k]) &&
        v["title"].as_str().unwrap().contains(q["search"].as_str().unwrap_or(""))
       });
       let offset=q["offset"].as_u64().unwrap() as usize;
       let end=(offset+90).min(rows.len());
       Ok(project(op,json!({"items":rows[offset.min(end)..end],"total":rows.len(),"nextOffset":(end<rows.len()).then_some(end),
       "projectLabels":{"p1":"控制台设计","p2":"实验与评审"},"projects":["p1","p2"],"sources":["codex","deepseek","claude","antigravity"],
       "stateCounts":{"running":41,"waiting":42}})))
     }
     "history"|"preview"=>{
       let earlier=args["before"].is_u64();let id=args["id"].as_str().unwrap();
       let mut messages=vec![];
       if earlier{
         messages.push(json!({"id":"old","text":"更早的核对记录","isPrompt":true}));
       }else{
         for i in 0..6{
           let text=if i%2==0{"把本轮进展和还要确认的事项整理一下。"}else{"**本轮进展**\n已完成项目分组、历史搜索与会话同步。\n\n- 保留切换前的草稿\n- 消息按来源区分\n- 可以直接把这条结果转交给另一个智能体"};
           messages.push(json!({"id":format!("m{i}"),"text":text,"role":if i%2==0{"user"}else{"assistant"},"isPrompt":i%2==0,"timestamp":now-chrono::Duration::minutes(12-i*2)}));
         }
         if id=="desk-1"{messages.push(json!({"text":"<img src=x onerror=alert(1)>","role":"assistant","id":"safe"}));}
       }
       if !earlier && id=="desk-0"{messages[5]["text"]=json!("已生成 [小结](小结.md)、[周报](report.html) 和 [图片](sample.png)。");}
       let mut page=json!({"session":{"cwd":root,"id":id,"source":"codex"},"messages":messages,"previousMessageCursor":(!earlier).then_some(20)});
       if op=="preview"{return preview::open(&page,&args)}
       preview::describe(&mut page,&args,true);
       Ok(project(op,page))
     }
     "targets"=>Ok(json!({"sessions":rows.iter().take(9).enumerate().map(|(i,r)|json!({"id":r["id"],"client":r["source"],"title":r["title"],"reachable":i!=8,"reason":if i==8{"客户端离线"}else{""}})).collect::<Vec<_>>(),"starts":[{"client":"codex","folders":["D:\\Projects"],"withoutFolder":true}]})),
     "traffic"=>Ok(json!({"enabled":true,"messages":[{"state":"queued","sentAtMs":now.timestamp_millis(),"from":{"client":"codex","title":"整理评审意见","sessionId":"desk-0"},"to":{"client":"deepseek","title":"复核实验数据","sessionId":"desk-1"}}]})),
     "stats"=>Ok(project(op,json!({"sessionCount":46,"totals":{"selectedTokens":46300221,"tokens":{"cacheRead":12263801,"reasoning":653061}},
        "providers":[{"name":"Codex","id":"codex","selectedTokens":36000000},{"name":"DeepSeek","id":"deepseek","selectedTokens":10300221}],
        "buckets":(0..24).map(|i|json!({"timestamp":now-chrono::Duration::hours(24-i),"selectedTokens":(6313*(i+3))%16521})).collect::<Vec<_>>()}))),
     "send"|"relay"=>{
       let target=&args["target"];
       if args["text"]=="拒绝"{return Ok(json!({"state":"refused","reason":"模拟未送达"}));}
       count.fetch_add(1,Ordering::SeqCst);
       if op=="relay"{assert_eq!(args["from"]["client"],"codex");assert_eq!(target["client"],"deepseek");assert_eq!(args["reply"],true);}
       if target["kind"]=="new"{return Ok(json!({"state":"started","sessionId":"new-1"}))}
       Ok(json!({"state":"queued"}))
     }
     _=>Err("unexpected request".into())
   }
 })).unwrap();
    let test = std::path::Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../tooling/windows-workbench/test/console.cjs");
    let status = Command::new("node")
        .arg(test)
        .env(
            "HUD_TEST_URL",
            format!("{}/#{}", server.url(), server.ticket()),
        )
        .status()
        .unwrap();
    assert!(status.success());
    assert_eq!(sends.load(Ordering::SeqCst), 3);
}
