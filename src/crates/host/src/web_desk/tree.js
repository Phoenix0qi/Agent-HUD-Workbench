import { $, badge, build, btn, el, fmt, exact, key } from "./view.js";

// Expanded branches are independent of root paging and keyword search.
// Resolve every level from an explicit (source, parentId) pair.
export function sessionTree(api, select, current, label) {
  const branches = new Map();
  let painted = new Set(), tick=0;
  function repaint(entry) {
    if (!entry.target?.isConnected) return;
    const active = document.activeElement;
    const focus = entry.target.contains(active) ? active.dataset.item : "";
    entry.target.replaceChildren();
    draw(entry);
    if(focus) [...entry.target.querySelectorAll("button")].find(b=>b.dataset.item===focus)?.focus({preventScroll:true});
  }
  async function fetchLevel(entry, offset, silent=false) {
    if(entry.busy) return;
    entry.busy=true;
    if(!silent) repaint(entry);
    const parent=entry.path.at(-1);
    try {
      const data=await api("children",{source:parent.source, parentId:parent.id,offset});
      if(branches.get(key(parent))!==entry)return;
      const ids=new Set(entry.path.map(key));
      const items=(data.items||[]).filter(item=>{
        const k=key(item);
        if(item.source!==parent.source || !item.id || item.parentId!==parent.id || ids.has(k))return false;
        ids.add(k);
        return true;
      });
      const next=Number.isInteger(data.nextOffset)&&data.nextOffset>offset?data.nextOffset:null;
      const changed=entry.error || !silent || JSON.stringify([items,data.total,next])!==entry.snapshot;
      Object.assign(entry, {items,total:data.total,next,offset,error:null,busy:false,snapshot:JSON.stringify([items,data.total,next])});
      if(changed)repaint(entry);
    } catch (err) {
      entry.busy=false;
      entry.error=err.message;
      if(branches.get(key(parent))===entry)repaint(entry);
    }
  }
  function draw(entry) {
    const group=entry.target;
    const parent=entry.path.at(-1);
    group.setAttribute("aria-busy",String(entry.busy));
    if(entry.error)group.append(btn("读取失败 · 重试",()=>fetchLevel(entry,entry.offset),"levelBtn"));
    if(!entry.items?.length&&!entry.error)group.append(el("small","levelInfo",entry.busy?"正在读取子会话…":"没有可显示的子会话"));
    for(const item of entry.items||[]){
      const branch=el("div","branch");
      const row=btn("",()=>select({...item, ancestors:entry.path}),"worker");
      row.dataset.item=key(item);
      row.setAttribute("aria-current",String(key(item)===key(current())));
      row.title=[label(item), item.titleHint,exact(item.tokens)+" Token · 只读"].filter(Boolean).join("\n");
      row.append(el("strong","cut",label(item)),build("div","line",badge(item.outcome||item.state),el("small","cut",fmt(item.tokens)+" Token")));
      branch.append(row);
      attach(branch,[...entry.path,item]);
      group.append(branch);
    }
    if(entry.next!=null||entry.offset>0){
      const prev=btn("上一页",()=>fetchLevel(entry,Math.max(0,entry.offset-16)),"levelBtn");
      const next=btn("下一页",()=>fetchLevel(entry,entry.next),"levelBtn");
      prev.disabled=entry.busy||!entry.offset;
      next.disabled=entry.busy||entry.next==null;
      group.append(build("div","line",prev,el("small","",Math.floor(entry.offset/16)+1+" / "+Math.max(1,Math.ceil(entry.total/16))),next));
    }
    group.setAttribute("aria-label",label(parent)+" 的子会话");
  }
  function attach(container,path){
    const parent=path.at(-1);
    if(!(parent.childCount>0)||path.length>32)return;
    const k=key(parent), box=el("div","branchRoot");
    container.append(box);
    const toggle=btn("",()=>{
      if(branches.has(k)){
        for(const [id,entry] of branches)if(entry.path.some(row=>key(row)===k))branches.delete(id);
        paint(); toggle.focus({preventScroll:true});
      }else{
        const entry={path,offset:0,busy:false};
        branches.set(k,entry);
        paint(); toggle.focus({preventScroll:true});
        void fetchLevel(entry,0);
      }
    },"levelBtn");
    toggle.dataset.item="parent"+k;
    toggle.title="展开或收起 · "+label(parent);
    function paint(){
      box.replaceChildren(toggle);
      const entry=branches.get(k);
      const count=entry?.total??parent.childCount;
      toggle.textContent=(entry?"⌄  ":"›  ")+count+" 个子会话";
      toggle.setAttribute("aria-expanded",String(!!entry));
      if(!entry)return;
      entry.path=path;
      entry.target=el("div","workerList");
      entry.target.setAttribute("role","group");
      box.append(entry.target);
      draw(entry);
    }
    painted.add(k);
    paint();
  }
  return {
    add:(frag,row)=>attach(frag,[row]),
    finish(){
      for (const id of branches.keys()) if(!painted.has(id))branches.delete(id);
      painted=new Set();
    },
    refresh(){
      // Keep polling bounded, even when many branches are expanded.
      const entries=[...branches.values()].filter(e=>e.target?.isConnected&&!e.busy);
      if(entries.length){ const entry=entries[tick++%entries.length];void fetchLevel(entry,entry.offset,true); }
    },
    reset(){branches.clear();painted.clear();},
    back(row) {
      if(!row.ancestors?.length)return;
      const parent=row.ancestors.at(-1);
      const up=btn("↰  "+label(parent),()=>select({...parent, ancestors:row.ancestors.slice(0,-1)}),"upTree cut");
      up.title="返回上级会话 · "+label(parent);
      up.setAttribute("aria-label",up.title);
      $("title").prepend(up);
    }
  };
}
