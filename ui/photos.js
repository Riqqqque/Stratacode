"use strict";
const photoDrafts = new Map();
let importingPhotos = false;
const viewer=$("viewer"), photoFull=$("photo-full");
function viewPhoto(src,caption) {
  photoFull.src=src;
  photoFull.alt=caption;
  $("photo-name").textContent=caption;
  viewer.classList.remove("zoomed");
  $("photo-zoom").textContent="Zoom in";
  viewer.showModal();
}
$("photo-close").onclick=()=>viewer.close();
viewer.onclose=()=>photoFull.removeAttribute("src");
$("photo-zoom").onclick=()=>{
  const zoomed=viewer.classList.toggle("zoomed");
  $("photo-zoom").textContent=zoomed?"Fit image":"Zoom in";
};
photoFull.onclick=$("photo-zoom").onclick;
const photoObserver = new IntersectionObserver(entries=>{
  for(const {target,isIntersecting} of entries) {
    if (!isIntersecting) continue;
    photoObserver.unobserve(target);
    target.loadPhoto();
  }
},{root:$("messages"),rootMargin:"240px"});
function photoView(source,caption) {
  const chat=selected;
  const button=node("button","Loading image…","photo");
  button.type="button";
  button.setAttribute("aria-label","Enlarge "+caption);
  button.loadPhoto=async()=>{
    try {
      const src=await invoke("photo",{id:chat,source});
      if (!button.isConnected || selected!==chat) return;
      const img=node("img");
      img.alt=caption;img.src=src;
      await img.decode();
      const log=$("messages"), follow=log.scrollHeight-log.clientHeight-log.scrollTop<80;
      button.replaceChildren(img);
      button.onclick=()=>viewPhoto(src,caption);
      if(follow) log.scrollTop=log.scrollHeight;
    } catch {
      button.textContent=caption+" · Image unavailable";
      button.disabled=true;
    }
  };
  photoObserver.observe(button);
  return button;
}
function renderAttachments() {
  const list=photoDrafts.get(selected)||[];
  const row=$("attachments");
  row.replaceChildren();
  row.hidden=!list.length;
  $("chat-input").required=!list.length;
  $("add-photo").disabled=list.length>=4 || importingPhotos;
  list.forEach((src,i)=>{
    const item=node("div");
    const thumb=node("button");
    const image=node("img");
    image.src=src;
    image.alt="Photo "+(i+1);
    thumb.append(image);
    thumb.onclick=()=>viewPhoto(src,image.alt);
    const remove=tool("x","Remove "+image.alt,()=>{
      if(busy||importingPhotos)return;
      list.splice(i,1);
      renderAttachments();
    });
    item.append(thumb,remove);
    row.append(item);
  });
}
async function attachPhotos(files) {
  if(!files.length || importingPhotos || busy)return;
  const key=selected,list=[...(photoDrafts.get(key)||[])];
  importingPhotos=true;
  chatControls();
  try {
    error("");
    if(files.length+list.length>4) throw new Error("Choose up to four images for each message.");
    for (const file of files) {
      if(!["image/jpeg","image/png","image/webp"].includes(file.type)||file.size>12*1024**2)
        throw new Error("Choose PNG, JPEG or WebP files up to 12 MiB each.");
      const bitmap=await createImageBitmap(file);
      const scale=Math.min(1,2048/Math.max(bitmap.width,bitmap.height));
      const canvas=node("canvas");
      canvas.width=Math.max(1,Math.round(bitmap.width*scale));
      canvas.height=Math.max(1,Math.round(bitmap.height*scale));
      canvas.getContext("2d").drawImage(bitmap,0,0,canvas.width,canvas.height);
      bitmap.close();
      list.push(canvas.toDataURL("image/png"));
      if(list.reduce((sum,s)=>sum+s.length-22,0)>16*1024**2)
        throw new Error("The converted images exceed 12 MiB. Attach fewer images.");
    }
    photoDrafts.set(key,list);
    if(selected===key)$("chat-input").focus();
  } catch(e) {error(e);}
  finally {importingPhotos=false;renderAttachments();chatControls();}
}
$("add-photo").onclick=()=>$("photo-file").click();
$("photo-file").onchange=e=>{
  const files=Array.from(e.target.files);
  e.target.value="";
  attachPhotos(files);
};
$("chat").addEventListener("paste",e=>{
  if(e.clipboardData.files.length){e.preventDefault();attachPhotos([...e.clipboardData.files]);}
});
document.addEventListener("dragover",e=>{if(e.dataTransfer.types.includes("Files"))e.preventDefault();});
document.addEventListener("drop",e=>{
  if(!e.dataTransfer.files.length)return;
  e.preventDefault();
  if(view==="chat"&&!document.querySelector("dialog[open]"))attachPhotos([...e.dataTransfer.files]);
});
