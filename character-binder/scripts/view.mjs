import {escapeHTML as h, safeImage} from "./model.mjs";
import {isGM} from "./archive.mjs";

export function imagePath(src) {
  const path = safeImage(src);
  return path.startsWith("/") || /^https?:/i.test(path) ? path : foundry.utils.getRoute(path);
}

export const icon = name => `<i class="fa-solid fa-${name}" aria-hidden="true"></i>`;
const button = (op, glyph, text, small=false) => `<button type="button" data-cb="${op}" aria-label="${h(text)}" title="${h(text)}"
  class="${small ? "inline-control icon fa-solid fa-"+glyph : ""}">${small ? "" : icon(glyph)+h(text)}</button>`;
export const option = (id, label, selected) => `<option value="${h(id)}" ${selected ? "selected" : ""}>${h(label)}</option>`;
const key = s => s.trim().toLowerCase();
export const profileName = p => p.name + " · " + p.count + " 张 (" + p.id.slice(0,6) + ")";
export const matches = (people, account) => people.filter(p => !p.user && key(p.name) === key(account.name));
export const pcTitle = c => [c.level ? "Lv. " + c.level : "", c.title].filter(Boolean).join(" · ") || c.system;

function accountRow(people, user) {
  const current = people.find(p => p.user === user.id);
  const candidates = matches(people, user);
  const suggestion = !current && candidates.length === 1 ? candidates[0] : null;
  const available = people.filter(p => !p.user || p.user === user.id);
  const select = available.map(p => option(p.id, profileName(p), p === (current ?? suggestion))).join("");
  const status = current ? "已绑定" : candidates.length ? "同名待确认" : "未绑定";
  const where = (current ?? suggestion)?.worlds.join("、");
  return `<li class="form-group cb-row" data-user="${h(user.id)}">
    <label>${h(user.name)} ${user.isGM ? icon("crown") : ""}<br><small>${user.active ? "在线 · " : ""}${status}</small></label>
    <div class="form-fields"><select aria-label="${h(user.name)} 的角色册" title="${h(where)}">
      ${option("new","新建同名档案",!current && !suggestion)}${select}${current ? option("","解除本世界绑定") : ""}
    </select>${button("bind",current ? "check" : "link",current ? "保存" : "绑定")}</div>
  </li>`;
}

function row(c, admin) {
  const op = c.actor ? "open" : "info";
  const label = c.actor ? "打开角色卡" : "查看存档";
  const available = c.system === game.system.id;
  const action = c.actor ? button("saveOne","floppy-disk","更新存档",true)
    : c.exists ? "<small>无控制权</small>" : !available ? ""
    : button("restore","file-import",admin || game.user.can("ACTOR_CREATE") ? "带入世界" : "申请导入");
  return `<li data-card="${h(c.id)}" class="flexrow">
    <img loading="lazy" src="${h(imagePath(c.img))}" width="40" height="40" alt="">
    <div class="cb-name">
      ${available ? `<a data-cb="${op}" role="button" tabindex="0" title="${label}">${h(c.name)}</a>` : h(c.name)}
      <small title="${h(c.origin)} · ${h(new Date(c.savedAt).toLocaleString())}">${h(pcTitle(c))} · ${c.exists ? "本世界" : h(c.origin)}</small>
    </div>
    ${action}${button("share","comment","展示到聊天栏",true)}${button("more","ellipsis","档案操作",true)}
  </li>`;
}

export function markup(data, tab, filter, error) {
  const admin = isGM(game.user);
  const count = admin && !error ? game.users.players.filter(u=>!data.people.some(p=>p.user === u.id)).length : 0;
  const accounts = admin && tab === "accounts";
  const nav = admin ? (accounts ? button("shelf","arrow-left","返回角色册") : button("accounts","link",count ? "账号绑定 ("+count+")" : "账号绑定")) : "";
  const selector = accounts ? `<strong>${h(game.world.title)}</strong>` : admin && data.people?.length ?
    `<select class="cb-person" aria-label="玩家档案">${data.people.map(p=>option(p.id,profileName(p),p.id === data.person?.id)).join("")}</select>` :
    `<strong>${data.person ? h(data.person.name)+" · "+data.cards.length+" 张" : "角色册"}</strong>`;
  let body;
  if (error) body = `<p>${h(error)}</p>`;
  else if (accounts) {
    const users = game.users.filter(u=>u.role > 0).sort((a,b) => Number(a.isGM)-Number(b.isGM) || Number(b.active)-Number(a.active));
    body = `<p class="hint">同名档案需确认。修改绑定不会改变本世界的角色控制权。</p>
      <menu class="standard-form scrollable cb-scroll">${users.map(u=>accountRow(data.people,u)).join("")}</menu>`;
  } else if (!data.person) body = `<p>${admin ? "请先在「账号绑定」中创建或选择档案。" : "请 GM 先绑定你的账号，然后刷新。"}</p>`;
  else body = `<div class="flexrow cb-tools">
      <input type="search" value="${h(filter)}" placeholder="搜索角色或职业" aria-label="搜索存档">
      ${button("save","plus","保存 PC")}${admin ? button("file","file-arrow-up","读取档案") : ""}
    </div>
    ${data.cards.length ? `<ol class="plain scrollable cb-scroll">${data.cards.map(c=>row(c,admin)).join("")}
      <li class="cb-no-match" hidden>没有匹配的角色</li></ol>` :
      '<p class="hint">暂时没有存档。可在角色目录右键选择「保存至角色册」。</p>'}`;
  return `<div class="standard-form cb-app"><div class="flexrow cb-tools">${selector}${nav}${button("refresh","rotate","刷新",true)}</div>${body}</div>`;
}
