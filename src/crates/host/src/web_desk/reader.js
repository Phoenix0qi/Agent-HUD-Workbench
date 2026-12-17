import {el} from "./view.js";

// Source is parsed in an inert template. Never adopt an untrusted element,
// copy navigation attributes, enable scripting or write markup to the app.
// The empty /paper.html frame also enforces its own restrictive HTTP CSP.
const htmlTags=new Set(("address article aside blockquote br b caption code col colgroup dd del details div dl dt em figcaption figure footer header h1 h2 h3 h4 h5 h6 hr i img ins kbd li main mark nav ol p pre q s section small span strong style sub summary sup table tbody td tfoot th thead time tr u ul").split(" "));
const svgTags=new Set("svg g path rect line polyline polygon circle ellipse text tspan title desc defs linearGradient radialGradient stop clipPath".split(" "));
const attrs=new Set(("style class id title dir lang colspan rowspan start align open width height alt viewBox preserveAspectRatio fill stroke stroke-width stroke-linecap stroke-dasharray stroke-linejoin stroke-dashoffset transform d x y x1 y1 x2 y2 cx cy r rx ry points text-anchor font-family font-size font-weight opacity fill-opacity stop-color offset").split(" "));
const svgNS="http://www.w3.org/2000/svg";

function paint(doc,source){
  const template=document.implementation.createHTMLDocument("").createElement("template");
  template.innerHTML=source;
  const fragment=doc.createDocumentFragment();
  const base=doc.createElement("style");
  base.textContent="*{box-sizing:border-box}body{margin:0;padding:20px;background:white;color:#213139;font:15px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}img,svg{max-width:100%}table{border-collapse:collapse}td,th{padding:.45em;border:1px solid #ddd}pre{white-space:pre-wrap}";
  doc.head.append(base);
  let count=0;
  function walk(parent,target,depth){
    if(depth>72)throw Error();
    for(const node of parent.childNodes){
      if(++count>22000)throw Error();
      if(node.nodeType===3){target.append(node.nodeValue);continue;}
      if(node.nodeType!==1)continue;
      const tag=node.localName;
      if(tag==="a"){walk(node,target,depth+1);continue;}
      const svg=node.namespaceURI===svgNS;
      if(svg?!svgTags.has(tag):!htmlTags.has(tag)) continue;
      const item=svg?doc.createElementNS(svgNS,tag):doc.createElement(tag);
      for(const a of node.attributes){
        if(!attrs.has(a.name)||a.namespaceURI)continue;
        if(/url\s*\(|@import/i.test(a.value))continue;
        item.setAttribute(a.name,a.value);
      }
      if(tag==="img"){
        const data=node.getAttribute("src")||"";
        if(/^data:image\/(png|jpeg|gif|webp);base64,[a-z0-9+/=]+$/i.test(data))item.src=data;
        else {target.append(doc.createTextNode(node.getAttribute("alt")||"〔外部图片已隐藏〕"));continue;}
      }
      if(tag==="style"){
        const css=node.textContent;
        if(/url\s*\(|@import|image-set\s*\(/i.test(css))continue;
        item.textContent=css;
      }else walk(node,item,depth+1);
      target.append(item);
    }
  }
  walk(template.content,fragment,0);
  doc.body.replaceChildren(fragment);
}

export function renderPaper(body,text){
  const frame=el("iframe","paperFrame");
  frame.title="HTML 静态预览";
  frame.setAttribute("sandbox","allow-same-origin");
  frame.referrerPolicy="no-referrer";
  frame.addEventListener("load",()=>{
    if(!frame.isConnected)return;
    try{
      if(frame.contentWindow.location.pathname!=="/paper.html")throw Error();
      paint(frame.contentDocument,text);
    }catch{frame.replaceWith(el("p","empty","页面内容过于复杂或已拦截。可切换至源码阅读。"));}
  },{once:true});
  frame.src="/paper.html";
  body.append(frame);
}

function inline(node,line) {
  for(const part of line.split(/(\*\*[^*\n]+\*\*|\x60[^\x60\n]+\x60)/g)){
    if(part.startsWith("**")&&part.endsWith("**")&&part.length>4)node.append(el("strong","",part.slice(2,-2)));
    else if(part.startsWith("\x60")&&part.endsWith("\x60")&&part.length>2)node.append(el("code","",part.slice(1,-1)));
    else node.append(part);
  }
  return node;
}

// Render a deliberately small non-navigating subset. Raw HTML stays text.
export function markdown(text) {
  const box=el("div","paperMd"),lines=text.replaceAll("\r","").split("\n");
  if(lines.length>12000||text.length>400000)return el("pre","paperSource",text);
  const cells=s=>s.trim().replace(/^\||\|$/g,"").split("|").map(v=>v.trim());
  const stops=/^ {0,3}(\x60{3,}|~{3,})/;
  let list=null;
  for(let i=0;i<lines.length;i++){
    const line=lines[i];
    const fence=stops.exec(line);
    const bullet=/^\s*([-*+]|\d+\.)\s+(.*)/.exec(line);
    if(bullet){
      const kind=bullet[1].endsWith(".")?"ol":"ul";
      if(list?.localName!==kind){list=el(kind);box.append(list);}
      list.append(inline(el("li"),bullet[2]));
      continue;
    }
    list=null;
    if(fence){
      const block=[];
      while(++i<lines.length && !lines[i].trimStart().startsWith(fence[1]))block.push(lines[i]);
      box.append(el("pre","",block.join("\n")));continue;
    }
    if(!line.trim())continue;
    if(line.includes("|") && lines[i+1]?.includes("|") && cells(lines[i+1]).every(v=>/^:?-{3,}:?$/.test(v))){
      const table=el("table");
      const add=(s,t)=>{const row=el("tr"); for(const c of cells(s).slice(0,64))row.append(inline(el(t),c));table.append(row);};
      add(line,"th");i++;
      while(lines[i+1]?.includes("|"))add(lines[++i],"td");
      const wrap=el("div","paperTable");wrap.append(table);box.append(wrap);
      continue;
    }
    const heading=/^(#{1,6})\s+(.*)/.exec(line);
    if(heading)box.append(inline(el("h"+heading[1].length),heading[2]));
    else if(line.startsWith("> "))box.append(inline(el("blockquote"),line.slice(2)));
    else if(/^(-{3,}|\*{3,})$/.test(line))box.append(el("hr"));
    else box.append(inline(el("p"),line));
  }
  return box;
}
