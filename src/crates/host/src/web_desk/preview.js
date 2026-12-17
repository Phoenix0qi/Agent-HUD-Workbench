import { $, build, btn, el } from "./view.js";
import { renderPaper, markdown } from "./reader.js";

const formats = new Map(Object.entries({
  md:"markdown",markdown:"markdown",htm:"html",html:"html",txt:"text",
  png:"image/png",gif:"image/gif",webp:"image/webp",jpg:"image/jpeg",jpeg:"image/jpeg"
}));
const typeTitle = kind => ({markdown:"Markdown",html:"HTML",text:"纯文本"})[kind] || "图片";
const isImage = kind => kind?.startsWith("image/");

export function filePreview(api, auth, selection) {
  const panel=$("preview"), body=$("paperBody"), tools=$("paperTools");
  let generation=0, url="", current=null, previous=null;
  const visible=()=>!panel.hidden;
  const status=text=>{$("paperInfo").textContent=text;};
  const release=()=>{
    body.replaceChildren();
    tools.replaceChildren();
    tools.hidden=true;
    if(url){URL.revokeObjectURL(url);url="";}
  };
  function open(name,kind){
    if(!visible())previous=document.activeElement;
    panel.hidden=false;
    $("chat").classList.add("withPaper","entered");
    $("previewToggle").setAttribute("aria-expanded","true");
    $("paperName").textContent=name;
    $("paperName").title=name;
    $("paperKind").textContent=kind;
    release();
    body.scrollTop=0;
    current=null;
    status("");
    return ++generation;
  }
  function close(restore=true){
    if(!visible())return;
    generation++;
    release();
    current=null;
    $("fileInput").value="";
    $("paperName").textContent="";
    $("paperName").title="";
    status("");
    panel.hidden=true;
    $("chat").classList.remove("withPaper","widePaper");
    $("previewToggle").setAttribute("aria-expanded","false");
    if(restore)(previous?.isConnected?previous:$("previewToggle")).focus({preventScroll:true});
    previous=null;
  }
  function message(text){
    body.replaceChildren(el("p","empty",text));
    status("可选择本地文件或拖入此处。文件只在浏览器中打开。");
  }
  function toggleSize(){
    const wide=$("chat").classList.toggle("widePaper");
    $("resizePaper").textContent=wide?"并排":"宽屏";
    $("resizePaper").setAttribute("aria-pressed",String(wide));
  }
  function render(source=false){
    if(!current)return;
    release();
    const {name,kind,data,origin}=current;
    const number=generation;
    const choices=el("div","chips");
    if(isImage(kind)){
      url=URL.createObjectURL(data);
      const image=el("img","paperImage");
      image.alt=name;
      image.onerror=()=>{if(generation===number && image.isConnected)message("这张图片无法解码，请核对文件格式。");};
      image.src=url;
      const fit=btn("适应窗口",()=>zoom(false)),original=btn("原始大小",()=>zoom(true));
      function zoom(large){
        image.classList.toggle("full",large);
        fit.setAttribute("aria-pressed",String(!large));original.setAttribute("aria-pressed",String(large));
      }
      zoom(false);
      choices.append(fit,original);
      body.append(build("div","imageStage",image));
    }else{
      if(kind!=="text"){
        const preview=btn("预览",()=>render(false)),raw=btn("源码",()=>render(true));
        preview.setAttribute("aria-pressed",String(!source));raw.setAttribute("aria-pressed",String(source));
        choices.append(preview,raw);
      }else choices.append(el("small","","UTF-8"));
      if(source||kind==="text")body.append(el("pre","paperSource",data));
      else if(kind==="markdown")body.append(markdown(data));
      else renderPaper(body,data);
    }
    const wide=$("chat").classList.contains("widePaper");
    const size=btn(wide?"并排":"宽屏",toggleSize);
    size.id="resizePaper";
    size.setAttribute("aria-pressed",String(wide));
    tools.append(choices,size);
    tools.hidden=false;
    status(origin+(kind==="html"?" · 静态预览，脚本和外部资源已停用":" · 只读"));
    body.scrollTop=0;
  }
  function done(id, name, kind, data, origin){
    if(id!==generation||!auth())return;
    $("paperKind").textContent=typeTitle(kind);
    current={name,kind,data,origin};
    render();
  }
  async function readLink(link,trigger){
    const row=selection();
    if(!row || auth()?.remote!==false)return;
    const room=$("history");
    const atEnd=room.scrollHeight-room.scrollTop-room.clientHeight<3;
    const token=open(link.name,"正在读取…");
    // Side-by-side reflows the conversation. Keep the selected attachment
    // and its siblings at the bottom, or preserve the reader's position.
    if(room.clientHeight){
      if(atEnd)room.scrollTop=room.scrollHeight;
      else if(trigger?.isConnected)trigger.scrollIntoView({block:"nearest",inline:"nearest"});
    }
    body.append(el("p","empty","正在核对原回复与项目文件…"));
    try{
      const result=await api("preview",{id:row.id,source:row.source,before:link.before,key:link.key});
      if(token!==generation)return;
      if(result.kind!==link.kind || result.name!==link.name || typeof result.data!=="string")throw Error("文件已发生变化，请重新读取会话。");
      const data=isImage(link.kind)?new Blob([Uint8Array.from(atob(result.data),c=>c.charCodeAt(0))],{type:link.kind}):result.data;
      done(token,link.name,link.kind,data,"来自本机项目");
    }catch(e){if(token===generation)message(e.message);}
  }
  function links(article,msg){
    if(auth()?.remote!==false||msg.isPrompt||!msg.files?.length)return;
    const shelf=el("div","fileShelf");
    for(const link of msg.files){
      const button=btn("",()=>readLink(link,button),"fileLink");
      button.title="并排预览 · "+link.name;
      button.append(el("small","",typeTitle(link.kind)),el("span","cut",link.name),el("span","","↗"));
      shelf.append(button);
    }
    article.append(shelf);
  }
  async function picked(file){
    if(!file||!auth())return;
    const kind=formats.get(file.name.split(".").pop().toLowerCase());
    const id=open(file.name,"本地文件");
    if(!kind) return message("支持 HTML、Markdown、TXT、PNG、JPEG、GIF 和 WebP。");
    const limit=isImage(kind)?6:1;
    if(file.size>limit*1024*1024)return message("当前格式支持 "+limit+" MiB 以内的文件。");
    try{
      if(isImage(kind)) done(id,file.name,kind,new Blob([file],{type:kind}),"本地选择 · 未上传");
      else{
        const value=new TextDecoder("utf-8",{fatal:true}).decode(await file.arrayBuffer());
        if(value.includes("\0"))throw Error();
        done(id,file.name,kind,value,"本地选择 · 未上传");
      }
    }catch{ if(id===generation)message("无法读取。文本文件请使用 UTF-8 编码。"); }
  }
  $("previewToggle").onclick=()=>{
    if(visible())return close();
    open("文件预览","与对话并排阅读");
    const links=[...$("history").querySelectorAll(".fileLink")];
    if(links.length){
      body.append(el("p","paperCaption","当前对话中的文件"));
      for(const link of links.slice(-24).reverse()){
        const mirror=link.cloneNode(true);
        mirror.onclick=()=>link.click();
        body.append(mirror);
      }
      status("选择一项后只读打开，或拖入本地文件。");
    }else {
      const pick=btn("选择文件",()=>$("fileInput").click(),"outline");
      body.append(build("div","fileIntro",el("strong","","拖入报告或图片"),el("p","","HTML、Markdown、TXT 或常用图片格式"),pick));
      status("手动选择的文件不会上传。文本最多 1 MiB，图片最多 6 MiB。");
    }
    $("chooseFile").focus({preventScroll:true});
  };
  $("chooseFile").onclick=()=>$("fileInput").click();
  $("fileInput").onchange=e=>{
    const file=e.target.files[0];e.target.value="";void picked(file);
  };
  $("closePaper").onclick=()=>close();
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape" && !$("dialog").open && !$("chat").hidden && visible()){
      e.preventDefault();close();
    }
  });
  const drag=e=>e.dataTransfer?.types?.includes("Files");
  document.addEventListener("dragover",e=>{
    if(!drag(e))return;
    e.preventDefault();
    if(auth() && !$("chat").hidden && !$("dialog").open)$("chat").classList.add("dropping");
  });
  document.addEventListener("dragleave",e=>{if(!e.relatedTarget)$("chat").classList.remove("dropping");});
  document.addEventListener("drop",e=>{
    if(!drag(e))return;
    e.preventDefault();$("chat").classList.remove("dropping");
    if(!$("chat").hidden && !$("dialog").open)void picked(e.dataTransfer.files[0]);
  });
  // Keep unrecognized destinations intact. The full original remains available
  // when a person explicitly transfers a reply.
  function caption(msg){
    if(!msg.files?.length || msg.isPrompt)return msg.text;
    const refs=new Set(msg.files.map(f=>f.reference));
    return msg.text.replace(/!?\[([^\]\n]{0,240})\]\((?:<([^>\n]{1,2048})>|([^)\n]{1,2048}))\)/g,
      (raw,label,quoted,plain)=>label && refs.has(quoted||plain)?label:raw);
  }
  return {clear:()=>close(false),close,visible,links,caption};
}
