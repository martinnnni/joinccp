// Shared by the real login page and the password-free demo entry.
export function authStory() {
  const make=(tag,className,text)=>{
    const node=document.createElement(tag);
    if(className) node.className=className;
    if(text) node.textContent=text;
    return node;
  };
  const story=make("div","auth-story");
  const copy=make("div","auth-story-copy");
  const title=make("h1","","党员发展计划");
  title.append(document.createElement("br"),document.createTextNode("辅助系统"));
  copy.append(make("span","story-intro","中国民航大学 / 培养流程"),title,make("p","","在这里统一查看培养进度、材料清单和站内通知"));
  const stages=make("ol","stage-strip");
  stages.setAttribute("aria-label","培养流程的五个阶段");
  for(const name of ["申请入党","积极分子培养","发展对象考察","接收预备党员","培养考察与转正"]) stages.append(make("li","",name));
  story.append(copy,stages);
  return story;
}
