"use strict";
(() => {
  const byId = (id) => document.getElementById(id);
  const all = (q, base=document) => [...base.querySelectorAll(q)];
  const motion = matchMedia("(prefers-reduced-motion: reduce)");
  const top = byId("menu");
  const closeNav=()=>top.setAttribute("aria-expanded","false");
  top.onclick=()=>top.setAttribute("aria-expanded",String(top.getAttribute("aria-expanded")!=="true"));
  document.addEventListener("click", e=>{
    if(!top.contains(e.target)) closeNav();
  });
  document.addEventListener("keydown", e=>{
    if(e.key==="Escape" && top.getAttribute("aria-expanded")==="true"){closeNav();top.focus()}
  });
  const root=document.documentElement;
  function theme(next){
    root.dataset.theme=next;
    byId("theme").setAttribute("aria-label",next==="dark"?"切换至浅色外观":"切换至深色外观");
    byId("theme").title=byId("theme").getAttribute("aria-label");
  }
  let pref;
  try{pref=localStorage.getItem("hud-guide-theme")}catch{}
  theme(["dark","light"].includes(pref)?pref:matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");
  byId("theme").onclick=()=>{
    theme(root.dataset.theme==="dark"?"light":"dark");
    try{localStorage.setItem("hud-guide-theme",root.dataset.theme)}catch{}
  };
  const dialog=byId("lightbox");
  for(const button of all("button.zoom")){
    button.onclick=()=>{
      const img=button.querySelector("img"),large=byId("large");
      large.src=img.currentSrc||img.src;large.alt=img.alt;
      dialog.showModal();
    };
  }
  dialog.addEventListener("click",e=>{ if(e.target===dialog||e.target===byId("large"))dialog.close() });
  for(const vid of all("video")){
    vid.addEventListener("play",()=>all("video").filter(v=>v!==vid).forEach(v=>v.pause()));
  }
  const video=byId("tour");
  if(video){
    const stage=document.querySelector(".render");
    stage.onpointermove=e=>{
      if(e.pointerType!=="mouse"||motion.matches)return;
      const box=stage.getBoundingClientRect();
      stage.style.setProperty("--ry",((e.clientX-box.left)/box.width-.5)*7+"deg");
      stage.style.setProperty("--rx",((e.clientY-box.top)/box.height-.5)*-5+"deg");
    };
    stage.onpointerleave=()=>{stage.style.cssText=""};
    const chapters=all("button[data-time]");
    function play(v){v.play().catch(()=>v.focus({preventScroll:true}))}
    byId("watch").addEventListener("click",()=>play(video));
    for(const c of chapters)c.onclick=()=>{
      video.currentTime=+c.dataset.time;
      play(video);
      if(video.getBoundingClientRect().top<0)video.scrollIntoView({block:"center"});
    };
    video.addEventListener("timeupdate",()=>{
      const active=chapters.filter(b=>video.currentTime+.005>=+b.dataset.time).pop();
      for(const el of chapters){
        if(el===active)el.setAttribute("aria-current","true");
        else el.removeAttribute("aria-current");
      }
    });
    const scenes=all("button[data-scene]"),details=all("[data-info]"),player=byId("scene").querySelector("video");
    for(const button of scenes){
      button.onclick=()=>{
        const id=button.dataset.scene;
        if(button.getAttribute("aria-pressed")!=="true"){
          for(const b of scenes)b.setAttribute("aria-pressed",String(button===b));
          for(const text of details)text.hidden=text.dataset.info!==id;
          player.title=button.textContent.slice(2,-1).trim()+"操作演示";
          player.poster="media/"+id+".png";
          player.src="media/"+id+".mp4";
        }else player.currentTime=0;
        play(player);
      }
    }
    const practice=byId("practice"),mock=byId("mismatch"),submit=practice.querySelector("[type=submit]"),
      field=practice.querySelector("fieldset"),cancel=byId("abort"),status=byId("simstatus"),
      two=byId("two"),write=byId("writepage"),sign=byId("signtext"),
      pager=byId("paging"),back=byId("previous"),forward=byId("next");
    let timer=0,checkpoint=0,page=0;
    function draw(done=false){
      const locked=done||!!timer;
      const writing=two.checked&&!page;
      byId("prompt-choice").textContent=two.checked?"配合这块牌子，现场先做什么？":"周末客流翻倍了，先做哪项调整？";
      field.hidden=writing;
      write.hidden=!writing;
      sign.disabled=write.disabled=locked||!two.checked;
      two.disabled=mock.disabled=field.disabled=locked;
      pager.hidden=!two.checked;
      forward.disabled=locked||page===1;
      back.disabled=locked||page===0;
      const count=Number(!!sign.value.trim())+Number(!!practice.elements.choice.value);
      byId("progress").textContent=(page+1)+" / 2　已答 "+count+"/2";
      submit.disabled=locked||!practice.elements.choice.value||(two.checked&&count<2);
      submit.textContent=done?"练习完成":timer?"核对中…":"核对并发送";
      cancel.hidden=!timer;
    }
    function stop(text,done=false){
      window.clearTimeout(timer);
      checkpoint++;timer=0;
      draw(done);
      status.textContent=text;
    }
    function go(to){
      if(timer)return;
      page=to;
      const choice=practice.elements.choice.value;
      stop(!two.checked?(choice?"已选「"+choice+"」。还没有提交。":"先选一项。选好之后也可以改。"):
        sign.value.trim()&&choice?"两题都答好了。你可以返回修改，也可以一起提交。":
        page?(choice?"还差第一题，点「上一题」补上。":"先选一项。需要改字可以回到上一题。"):
        "写好后点「下一题」。也可以先去看看下一题。");
    }
    two.onchange=()=>go(0);
    back.onclick=()=>go(0);
    forward.onclick=()=>go(1);
    field.onchange=()=>go(page);
    sign.oninput=()=>go(0);
    sign.onkeydown=e=>{
      if(e.key==="Enter"&&!e.isComposing&&e.keyCode!==229) {
        e.preventDefault();
        if(!e.repeat){go(1);(field.querySelector(":checked")||field.querySelector("input")).focus({preventScroll:true});}
      }
    };
    practice.onreset=()=>{
      two.checked=mock.checked=false;page=0;
      stop("先选一项。选好之后也可以改。");
      submit.disabled=true;
    };
    cancel.onclick=()=>{stop("已取消。选项和文字还在，本次不会提交。");submit.focus({preventScroll:true})};
    practice.onsubmit=e=>{
      e.preventDefault();
      const choice=practice.elements.choice.value, text=two.checked?sign.value.trim():"";
      if(!choice||field.disabled||timer||(two.checked&&!text))return;
      const rev=++checkpoint;
      status.textContent="正在核对示例原题，尚未提交。";
      timer=window.setTimeout(()=>{
        if(rev!==checkpoint)return;
        if(mock.checked)stop("找不到原题。答案已保留，取消勾选后可以重试。");
        else stop("练习完成。"+(text?"路标写着「"+text+"」。":"")+"你选了「"+choice+"」。没有发送任何真实消息。",true);
      },1150);
      draw();
      cancel.focus({preventScroll:true});
    };
    draw();
  }
  const search=byId("search");
  if(search){
    const links=all("#toc a"),results=byId("results"),counter=byId("hits");
    const chapters=links.map(link=>({link,section:byId(link.hash.slice(1))}));
    const mark=(entry)=>{
      for(const c of chapters){
        if(entry===c)c.link.setAttribute("aria-current","location");
        else c.link.removeAttribute("aria-current");
      }
    };
    let scheduled=false;
    function active(){
      if(scheduled)return;
      scheduled=true;
      requestAnimationFrame(()=>{
        let current=chapters[0];
        for(const c of chapters)if(c.section.getBoundingClientRect().top<160)current=c;
        mark(current);scheduled=false;
      })
    }
    window.addEventListener("scroll",active,{passive:true});active();
    function query(){
      const q=search.value.trim().toLowerCase();
      results.replaceChildren();
      if(!q){results.hidden=true;counter.textContent="";return}
      const words=q.split(/\s+/);
      const matches=chapters.filter(({section})=>words.every(w=>(section.textContent+" "+(section.dataset.terms||"")).toLowerCase().includes(w)));
      results.hidden=false;
      counter.textContent=matches.length?"找到 "+matches.length+" 个章节":"没有找到。试试「核对」或「安装」。";
      for(const c of matches){
        const a=document.createElement("a");a.href=c.link.hash;a.textContent=c.link.textContent;
        a.onclick=()=>{search.value="";query();c.section.focus({preventScroll:true})};
        results.append(a);
      }
    }
    search.oninput=query;
    document.addEventListener("keydown",e=>{
      if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey||dialog.open)return;
      if(e.key==="/"&&e.target!==search&&e.target.tagName!=="VIDEO"){
        e.preventDefault();search.focus();search.select();
      }else if(e.key==="Escape"&&search.value){search.value="";query();search.focus()}
      else if(e.target===search&&e.key==="Enter"){e.preventDefault();results.querySelector("a")?.click()}
    });
    byId("print").onclick=()=>window.print();
  }
})();
