'use strict';
const $ = (selector) => document.querySelector(selector);
const icon = (id, size = 20) =>
  `<svg class="icon" aria-hidden="true" width="${size}" height="${size}"><use href="/static/icons.svg#${id}"></use></svg>`;
const num = (n) => Number(n).toLocaleString('ru-RU');
const money = (n) => num(n) + ' ₽';
const pct = (n) => num(n / 10) + '%';
const units = (n) => `${num(n)} AUR`;
const short = (h) => h.slice(0, 8) + '…' + h.slice(-6);
const date = (t) =>
  new Date(t * 1000).toLocaleString('ru-RU', {
    timeZone: 'Asia/Tomsk',
    dateStyle: 'short',
    timeStyle: 'short',
  });
const clock = (t) => new Date(t * 1000).toLocaleTimeString('ru-RU', { timeZone: 'Asia/Tomsk' });
const initials = (name) =>
  name
    .split(' ')
    .map((n) => n[0])
    .join('');
const person = (id) => state.people[id];
const me = () => person(actor);
const page = () =>
  ['market', 'portfolio', 'chain'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'auction';
const modal = $('#modal');
const title = 'Квартира на проспекте Ленина';
const rooms = ['Гостиная', 'Спальня', 'Кухня', 'Ванная', 'Лоджия'];
const labels = {
  deploy: 'Развёртывание контракта',
  tokenize: 'Токенизация квартиры',
  start: 'Открытие торгов',
  bid: 'Ставка',
  settle: 'Итоги торгов',
  gift: 'Дарение долей',
  buy: 'Покупка долей',
  list: 'Доли выставлены',
  cancel: 'Снятие с продажи',
};
let actor = Number(sessionStorage.getItem('aurum-account') ?? 1);
if (!Number.isInteger(actor) || actor < 0 || actor > 4) actor = 1;
let state,
  offset = 0,
  slide = 0,
  detail = 'about',
  bidValue,
  busy = false,
  loading = false,
  toastTimer;
let filter = 'all';
const liked = () => localStorage.getItem('aurum-fav-' + actor) === '1';
const button = (cmd, glyph, caption, cls = 'gold', attrs = '') =>
  `<button type="button" class="${cls}" data-do="${cmd}" ${attrs}>${glyph ? icon(glyph) : ''}${caption}</button>`;
const tool = (cmd, glyph, caption, cls = 'round') =>
  button(cmd, glyph, '', cls, `title="${caption}" aria-label="${caption}"`);
const row = (key, val) => `<div class="row"><span class="muted">${key}</span><strong>${val}</strong></div>`;
const badge = (text, live = false) =>
  `<span class="badge ${live ? 'live' : ''}">${live ? '<i class="pulse"></i>' : ''}${text}</span>`;
const avatar = (p) => `<span class="avatar">${p.id === 0 ? icon('landmark', 19) : initials(p.name)}</span>`;
const idline = (h) =>
  `<button class="link hash" data-do="copy" data-copy="${h}">${short(h)}${icon('copy', 15)}</button>`;
const packageName = (n) => `${units(n)} · ${pct(n)} квартиры`;
const tab = (id, label) => button('tab', '', label, id === detail ? 'selected' : '', `data-tab="${id}"`);
function toast(message) {
  clearTimeout(toastTimer);
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  toastTimer = setTimeout(() => (el.hidden = true), 4200);
}
function profile() {
  return `${button('wallet', 'wallet', money(me().money), 'wallet')}
    <button class="profile" data-do="profile" aria-label="Сменить участника">
      ${avatar(me())}<span class="username">${me().name}</span>${icon('chevron-down', 16)}
    </button>`;
}
function heading(name, subtitle, actions = '') {
  return `<section class="heading"><div><h1>${name}</h1><div class="sub">${subtitle}</div></div>
    <div class="tools">${actions}</div></section>`;
}
function gallery(big = false) {
  return `<div class="gallery ${big ? 'large' : ''}">
    <div class="photo">
      <img src="/static/photos/${slide}.webp" alt="${rooms[slide]}" data-do="${big ? 'next' : 'zoom'}">
      ${tool('prev', 'chevron-left', 'Предыдущее фото', 'round glass prev')}
      ${tool('next', 'chevron-right', 'Следующее фото', 'round glass next')}
      <span class="counter glass">${icon('images', 16)} ${slide + 1} / 5</span>
      ${tool(big ? 'close' : 'zoom', big ? 'x' : 'maximize-2', big ? 'Закрыть' : 'На весь экран', 'round glass zoom')}
    </div>
    <div class="thumbs">${rooms.map((room, i) => `<button data-do="photo" data-id="${i}" class="${slide === i ? 'current' : ''}" aria-label="${room}" aria-pressed="${i === slide}"><img src="/static/photos/${i}.webp" alt="${room}"></button>`).join('')}</div>
  </div>`;
}
function photos(n) {
  slide = (n + 5) % 5;
  document.querySelectorAll('.gallery').forEach((el) => {
    const img = el.querySelector('.photo img');
    img.src = `/static/photos/${slide}.webp`;
    img.alt = rooms[slide];
    el.querySelector('.counter').innerHTML = `${icon('images', 16)} ${slide + 1} / 5`;
    el.querySelectorAll('.thumbs button').forEach((btn, i) => {
      btn.classList.toggle('current', i === slide);
      btn.setAttribute('aria-pressed', String(i === slide));
    });
  });
}
function timer() {
  const el = $('#timer');
  if (!el) return;
  const left = Math.max(0, state.auction.end - Math.floor((Date.now() + offset) / 1000));
  const parts = [
    Math.floor(left / 86400),
    Math.floor(left / 3600) % 24,
    Math.floor(left / 60) % 60,
    left % 60,
  ];
  el.innerHTML = parts
    .map(
      (n, i) =>
        `<span>${String(n).padStart(2, '0')}<small>${['дней', 'часов', 'минут', 'секунд'][i]}</small></span>`,
    )
    .join('<b>:</b>');
  if (!left && !busy) refresh();
}
function minBid() {
  const a = state.auction;
  return a.price ? a.price + a.step : a.start;
}
function changeBid(price) {
  bidValue = Math.max(minBid(), Math.min(price, 1e9));
  $('#bidInput').value = num(bidValue);
  $('[data-do="minus"]').disabled = bidValue <= minBid();
}
function bidCard() {
  const a = state.auction;
  const isBank = actor === 0;
  let body = '';
  if (!a.id) {
    body = `<div class="empty">${icon(state.nft ? 'gavel' : 'blocks', 42)}
      <h2>${state.nft ? 'Лот готов к торгам' : 'Подготовка лота'}</h2>
      <p>${state.nft ? 'Банк может выставить на аукцион пакет из доступных долей.' : 'Сначала банк выпускает NFT квартиры и 1 000 долей AUR.'}</p>
      ${isBank ? bankTools() : button('profile', 'landmark', 'Выбрать роль банка')}</div>`;
  } else {
    body = `<div class="bid-head">
        <span>${a.active ? (a.price ? 'Текущая ставка' : 'Стартовая цена') : a.price ? 'Итоговая ставка' : 'Стартовая цена'}</span>
        ${badge(a.active ? 'Торги идут' : 'Торги завершены', a.active)}
      </div>
      <div class="amount">${money(a.price || a.start)}</div>
      <div class="package">${icon('chart-pie', 17)} Пакет из ${num(a.units)} AUR <i></i> ${pct(a.units)} квартиры</div>
      <hr>`;
    if (a.active) {
      body += `<div class="time-label">${icon('clock-3', 17)} До конца торгов</div><div id="timer" title="По Томску до ${date(a.end)}"></div>
        <div class="step">Шаг ставки <strong>${money(a.step)}</strong></div>`;
      if (isBank)
        body += `<p class="note">Банк продаёт пакет. Для ставки выберите покупателя в меню профиля.</p>${bankTools()}`;
      else if (actor === a.leader)
        body += `<p class="success">${icon('circle-check')} Ваша ставка лидирует</p>${button('wallet', 'wallet', 'Проверить резерв', 'outline wide')}`;
      else
        body += `<div class="stepper">
        ${tool('minus', 'minus', 'Уменьшить ставку', 'adjust')}
        <label><input id="bidInput" inputmode="numeric" maxlength="13" aria-label="Сумма ставки"> ₽</label>
        ${tool('plus', 'plus', 'Увеличить ставку', 'adjust')}</div>
        ${button('bid', 'gavel', 'Сделать ставку', 'gold wide bid')}`;
    } else {
      body += `<div><h2>${a.leader !== null ? 'Победитель' : 'Ставок не было'}</h2>
       <p>${a.leader !== null ? person(a.leader).name + ' получает ' + units(a.units) + '.' : 'Доли возвращены банку.'}</p>
       ${row('Завершение по Томску', date(a.end))}</div>
       ${isBank ? bankTools() : button('market', 'store', 'Перейти на рынок долей', 'gold wide')}`;
    }
  }
  return `<section class="panel bidcard">${body}</section>`;
}
function bankTools() {
  if (!state.nft) return button('tokenize', 'blocks', 'Токенизировать квартиру', 'gold wide');
  if (state.auction.active) return button('finish', 'timer', 'Перейти к итогам', 'gold wide');
  return me().shares
    ? button('start', 'gavel', 'Открыть торги', 'gold wide')
    : '<p>У банка нет свободных долей.</p>';
}
function details() {
  const specs = [
    ['scan', '148,6 м²', 'Площадь'],
    ['door-open', '4', 'Комнаты'],
    ['layers', '7 из 9', 'Этаж'],
    ['move-vertical', '3,4 м', 'Потолки'],
  ];
  const a = state.auction;
  let content = '';
  if (detail === 'about') {
    content = `<div class="specs">${specs.map(([glyph, value, label]) => `<div>${icon(glyph, 24)}<div><b>${value}</b><small>${label}</small></div></div>`).join('')}</div>
      <p>Светлая четырёхкомнатная квартира в центре Томска. В гостиной с панорамными окнами обустроена обеденная зона. Из спальни можно выйти на застеклённую лоджию с видом на город.</p>
      <p>В отделке использованы натуральный орех, дуб и мрамор. В квартире две спальни, кабинет, кухня с островом и два санузла.</p>
      ${row('Продавец', 'Банк Аурум')}${row('Основание продажи', 'Взыскание залогового имущества')}
      <p class="note">Учебный объект. Адрес условный, изображения созданы с помощью ИИ. Сделки проводятся только в локальной сети.</p>`;
  } else if (detail === 'token') {
    content = `<p>Уникальный токен квартиры хранится на адресе контракта AURUM. Одна из 1 000 равных долей соответствует 0,1% объекта в учебной модели.</p>
      ${row('NFT квартиры · ERC-721', state.nft ? idline(state.nft) : 'Нет выпуска')}
      ${row('Контракт долей · ERC-20', idline(state.contract))}
      ${row('Общий выпуск', units(state.supply))}
      ${a.active ? row('На аукционе', packageName(a.units)) : ''}
      ${row('В продаже на рынке', units(state.people.reduce((s, p) => s + p.listed, 0)))}
      ${button('chain', 'blocks', 'Открыть блокчейн', 'outline')}`;
  } else {
    content = `<p>${a.id ? `На торги выставлен пакет из ${units(a.units)}. Ставка относится ко всему пакету. Стартовая цена составляет ${money(a.start)}, шаг составляет ${money(a.step)}.` : 'Банк задаёт стартовую цену, размер пакета и шаг при открытии торгов.'}</p>
      <p>Побеждает максимальная принятая ставка. Контракт резервирует сумму лидера. Когда другой покупатель предлагает больше, резерв предыдущего лидера возвращается на его баланс.</p>
      <p>При подведении итогов победитель получает доли, а банк получает сумму ставки. Если ставок нет, пакет возвращается банку.</p>
      ${a.id ? row('Окончание по Томску', date(a.end)) : ''}${button('help', 'circle-help', 'Памятка участника', 'link')}`;
  }
  return `<section class="details"><div class="tabs">${tab('about', 'Об объекте')}${tab('token', 'Токенизация')}${tab('rules', 'Условия торгов')}</div>${content}</section>`;
}
function history() {
  const bids = state.events.filter((e) => e.action === 'bid' && e.round === state.auction.id);
  return `<section class="history">
    <div class="section-title"><h2>История ставок</h2><span class="count">${bids.length}</span></div>
    ${
      bids
        .map(
          (e) => `<button class="entry" data-do="block" data-id="${e.block}">
      ${avatar(person(e.actor))}<span>${person(e.actor).name}${actor === e.actor ? ' (вы)' : ''}<small>${date(e.time)}</small></span><strong>${money(e.price)}</strong>
    </button>`,
        )
        .join('') || '<p class="muted">Ставок пока нет</p>'
    }
  </section>`;
}
function auction() {
  const tools =
    tool(
      'fav',
      'heart',
      liked() ? 'Убрать из избранного' : 'В избранное',
      liked() ? 'round liked' : 'round',
    ) + tool('share', 'share-2', 'Поделиться лотом');
  const line = `<span class="lot">Лот № ${String(state.auction.id || 1).padStart(3, '0')}</span><span class="sep"></span>${icon('map-pin', 17)} Томск, проспект Ленина, 86`;
  return (
    heading(title, line, tools) +
    `<div class="auction-grid">${gallery()}${bidCard()}${details()}${history()}</div>`
  );
}
function summary(items) {
  return `<div class="summary panel">${items.map(([k, v]) => `<div><small>${k}</small><b>${v}</b></div>`).join('')}</div>`;
}
function market() {
  const offers = state.people.filter((p) => p.listed).sort((a, b) => a.price - b.price);
  return (
    heading(
      'Рынок долей',
      'Продажа и покупка AUR по фиксированной цене',
      me().listed
        ? button('cancel', 'x', 'Снять с продажи', 'outline')
        : button('list', 'tag', 'Продать доли'),
    ) +
    `<div class="panel asset"><img src="/static/photos/0.webp" alt="Гостиная"><div><h2>${title}</h2>
    <p>Томск, проспект Ленина, 86 · 1 AUR = 0,1% объекта</p>${button('auction', 'arrow-left', 'К аукциону', 'link')}</div></div>
    <div class="section-title"><h2>Предложения</h2><span class="count">${offers.length}</span></div>
    <div class="offers">${
      offers
        .map(
          (
            p,
          ) => `<div class="panel offer"><div class="identity">${avatar(p)} ${p.name} ${p.id === actor ? badge('Вы') : ''}</div>
    <h2>${money(p.price)} <small>за 1 AUR</small></h2>
    ${row('Доступно', units(p.listed))}${row('Весь пакет', money(p.listed * p.price))}
    ${p.id === actor ? button('cancel', 'x', 'Снять с продажи', 'outline wide') : button('buy', 'coins', 'Купить доли', 'gold wide', `data-id="${p.id}"`)}</div>`,
        )
        .join('') || '<p class="muted">Открытых предложений пока нет.</p>'
    }</div>`
  );
}
function portfolio() {
  const p = me(),
    a = state.auction,
    reserve = a.active && actor === a.leader ? a.price : 0;
  const locked = actor === 0 && a.active ? a.units : 0;
  const own = p.shares + p.listed + locked;
  return (
    heading(
      'Мой портфель',
      p.name + ' · ' + (actor ? 'Покупатель' : 'Продавец'),
      button('profile', 'users-round', 'Сменить участника', 'outline'),
    ) +
    summary([
      ['Доступно', money(p.money)],
      ['Резерв ставки', money(reserve)],
      ['Всего долей', units(own)],
      ['Доля квартиры', pct(own)],
    ]) +
    `<div class="panel asset"><img src="/static/photos/0.webp" alt="Квартира">
    <div><h2>${title} ${liked() ? icon('heart') : ''}</h2><p>Свободно ${units(p.shares)} · В продаже ${units(p.listed)}${actor === 0 ? ' · На торгах ' + units(locked) : ''}</p>
    <div class="actions">${p.listed ? button('cancel', 'x', 'Снять с продажи', 'outline') : button('list', 'tag', 'Продать доли')}
      ${button('gift', 'gift', 'Подарить', 'outline')}${button('auction', 'arrow-right', 'К торгам', 'link')}</div></div></div>
    ${actor === 0 ? `<div class="panel admin"><h2>Управление лотом</h2><div class="actions">${bankTools()}${button('reset', 'refresh-cw', 'Начать с нуля', 'outline')}${button('demo', 'history', 'Вернуть демосценарий', 'outline')}</div></div>` : ''}
    <h2>Мои операции</h2>${ledger(state.events.filter((e) => [e.actor, e.target].includes(actor)))}`
  );
}
function caption(e) {
  if (e.action === 'deploy') return 'AURUM';
  if (e.action === 'tokenize') return 'NFT + 1 000 AUR';
  if (e.action === 'bid') return money(e.price);
  if (e.action === 'settle') return e.price ? money(e.price) : 'Без ставок';
  return (
    units(e.units) +
    (e.price
      ? ' · ' + money(e.price * (e.action === 'buy' ? e.units : 1)) + (e.action === 'list' ? ' / AUR' : '')
      : '')
  );
}
function ledger(events) {
  return `<div class="ledger">${
    events
      .map(
        (e) => `<button class="entry" data-do="block" data-id="${e.block}">
    <span class="blocknum">#${e.block}</span><span>${labels[e.action]}<small>${person(e.actor).name} · ${date(e.time)}</small></span>
    <span class="tx">${short(e.tx)}</span><strong>${caption(e)}</strong>${icon('chevron-right', 17)}</button>`,
      )
      .join('') || '<p class="muted">Здесь появятся операции участника.</p>'
  }</div>`;
}
function blockchain() {
  const events = state.events.filter((e) => filter === 'all' || e.action === filter);
  return (
    heading(
      'Блокчейн',
      `<i class="pulse"></i> Ethereum · Py-EVM · ID ${state.network}`,
      button('help', 'info', 'О сети', 'outline'),
    ) +
    summary([
      ['Высота цепочки', num(state.events[0].block)],
      ['Транзакции', num(state.events.length)],
      ['Расход газа', num(state.events.reduce((sum, e) => sum + e.gas, 0))],
      ['Выпуск AUR', num(state.supply)],
    ]) +
    `<div class="panel contracts"><div class="identity">${icon('blocks', 30)}<h2>Смарт-контракты</h2></div>
     ${row('Доли и аукцион · ERC-20', idline(state.contract))}${row('Квартира № 1 · ERC-721', state.nft ? idline(state.nft) : 'Нет выпуска')}
     ${state.nft ? row('Хеш метаданных NFT', idline(state.digest)) : ''}
     <div class="actions"><a class="link" href="/static/property.json" download>${icon('download', 16)} Паспорт объекта</a>
     ${state.nft ? `<span class="${state.matches ? 'success' : 'error'}">${state.matches ? 'Хеш совпадает с NFT' : 'Хеш не совпадает с NFT'}</span>` : ''}</div></div>
    <div class="section-title"><h2>Транзакции</h2><select id="filter" aria-label="Фильтр операций"><option value="all">Все операции</option>
    ${Object.entries(labels)
      .map(([v, n]) => `<option value="${v}" ${filter === v ? 'selected' : ''}>${n}</option>`)
      .join('')}</select></div>
    ${ledger(events)}`
  );
}
function render() {
  document.querySelectorAll('nav a').forEach((a) => a.classList.toggle('active', a.hash === '#' + page()));
  $('#account').innerHTML = profile();
  $('#content').innerHTML = { auction, market, portfolio, chain: blockchain }[page()]();
  if ($('#bidInput')) changeBid(bidValue || minBid());
  timer();
}

function openModal(name, body, cls = '') {
  modal.className = cls;
  modal.innerHTML = `<div class="modhead"><h2 id="modal-title">${name}</h2>${tool('close', 'x', 'Закрыть', 'link')}</div>${body}`;
  modal.showModal();
}
function chooseUser() {
  openModal(
    'Сменить участника',
    `<p>Выберите профиль для работы в учебной сети.</p>
    ${state.people
      .map(
        (p) => `<button class="entry" data-do="actor" data-id="${p.id}">
    ${avatar(p)}<span>${p.name}<small>${p.id ? 'Покупатель' : 'Банк · продавец'}</small></span>${p.id === actor ? icon('check') : ''}</button>`,
      )
      .join('')}
    <p class="note">Для выпуска токенов и управления торгами выберите банк.</p>`,
  );
}
function wallet() {
  const p = me(),
    a = state.auction;
  openModal(
    'Мой кошелёк',
    `<div class="identity">${avatar(p)}${p.name}</div>
    ${row('Свободные средства', money(p.money))}
    ${row('Зарезервировано', money(a.active && a.leader === actor ? a.price : 0))}
    ${row('Доступные доли', units(p.shares))}${row('На рынке', units(p.listed))}
    ${row('Адрес в сети', idline(p.address))}
    <p>Баланс в учебных рублях. Расход газа оплачивается тестовым ETH отдельно.</p>
    ${button('portfolio', 'briefcase-business', 'Мой портфель', 'gold wide')}`,
  );
}
function help() {
  openModal(
    'Как работает AURUM',
    `<p><b>Покупатель.</b> Выберите размер ставки и подтвердите её. Для проверки возврата резерва смените участника в верхнем меню и предложите больше.</p>
    <p><b>Владелец.</b> В портфеле можно подарить доли или выставить их на продажу. Любой другой участник может выкупить часть предложения.</p>
    <p><b>Банк.</b> Выберите банк в меню профиля. Переход к итогам переместит время локальной сети к окончанию торгов. В портфеле банка можно запустить новый раунд или начать демонстрацию с этапа токенизации.</p>
    <p><b>Блокчейн.</b> В каждом блоке одна транзакция. Нажмите на операцию, чтобы сверить квитанцию и хеши блоков в Py-EVM. Время указано по Томску.</p>
    <p class="note">Все роли открыты для демонстрации. Реальных денег и прав на квартиру здесь нет.</p>`,
  );
}
function block(id) {
  const e = state.events.find((t) => t.block === id);
  if (!e) return;
  const detail = e.action === 'settle' ? 'Получатель долей' : e.action === 'buy' ? 'Продавец' : 'Получатель';
  openModal(
    `Блок № ${id}`,
    `<div class="section-title">${badge('Подтверждено', true)}${date(e.time)} · ${clock(e.time)}</div>
    ${row(labels[e.action], caption(e))}${row('Отправитель', person(e.actor).name)}
    ${e.target != null ? row(detail, person(e.target).name) : ''}
    ${e.round ? row('Раунд', e.round) : ''}${row('Расход газа', num(e.gas))}
    ${row('Комиссия', num((e.gas * e.gasPrice) / 1e9) + ' Gwei')}
    ${[
      ['Транзакция', e.tx],
      ['Хеш блока', e.hash],
      ['Предыдущий блок', e.parent],
    ]
      .map(
        ([label, h]) =>
          `<div class="digest">${label} ${button('copy', 'copy', '', 'link', `data-copy="${h}" aria-label="Скопировать"`)}<code>${h}</code></div>`,
      )
      .join('')}
    <div id="verified"></div>${button('verify', 'shield-check', 'Проверить блок', 'gold wide', `data-id="${id}"`)}`,
  );
}
function field(key, label, value, max = 1000000000) {
  return `<label class="field">${label}<input type="number" required min="1" max="${max}" step="1" name="${key}" value="${value}"></label>`;
}
function transaction(action, target) {
  const a = state.auction,
    p = me(),
    seller = person(target);
  let name,
    content,
    submit = 'Подтвердить';
  const params = { action, actor, revision: state.revision };
  if (['gift', 'list'].includes(action) && !p.shares) {
    openModal(
      'Нет свободных долей',
      '<p>Купите доли на рынке или снимите своё предложение с продажи.</p>' +
        button('market', 'store', 'Рынок долей', 'gold wide'),
    );
    return;
  }
  switch (action) {
    case 'bid':
      params.price = Number($('#bidInput').value.replace(/\s/g, ''));
      if (
        !Number.isSafeInteger(params.price) ||
        params.price < minBid() ||
        (params.price - a.start) % a.step
      ) {
        toast(`Минимальная ставка ${money(minBid())}. Шаг ${money(a.step)}.`);
        return;
      }
      if (params.price > p.money) {
        toast('Недостаточно свободных средств для ставки.');
        return;
      }
      name = 'Подтверждение ставки';
      content = `<p>${title}</p>${row('Размер пакета', packageName(a.units))}${row('Ваша ставка', money(params.price))}
      ${row('Останется доступно', money(p.money - params.price))}
      <p>Контракт зарезервирует ставку. Если другой покупатель предложит больше, средства вернутся на баланс.</p>`;
      submit = 'Подтвердить ставку';
      break;
    case 'gift':
      name = 'Подарить доли';
      content = `<p>Получатель получит доли без оплаты. Отменить перевод нельзя.</p>
        <label class="field">Получатель<select name="target">${state.people
          .filter((u) => u.id !== actor)
          .sort((a, b) => Number(!a.id) - Number(!b.id))
          .map((u) => `<option value="${u.id}">${u.name}</option>`)
          .join('')}</select></label>
        ${field('units', `Количество AUR (доступно ${p.shares})`, 1, p.shares)}`;
      submit = 'Передать в дар';
      break;
    case 'list':
      name = 'Продажа долей';
      content = `<p>Доли будут зарезервированы до покупки или снятия с продажи. Возможен частичный выкуп.</p>
        ${field('units', `Количество AUR (доступно ${p.shares})`, 1, p.shares)}${field('price', 'Цена за 1 AUR, ₽', 27500)}<div id="total"></div>`;
      submit = 'Выставить на продажу';
      break;
    case 'buy':
      name = 'Покупка долей';
      params.target = target;
      params.price = seller.price;
      content = `${row('Продавец', seller.name)}${row('Цена за долю', money(seller.price))}${row('Ваш баланс', money(p.money))}
        ${field('units', `Количество AUR (доступно ${seller.listed})`, 1, seller.listed)}<div id="total"></div>`;
      submit = 'Подтвердить покупку';
      break;
    case 'cancel':
      name = 'Снять с продажи';
      content = `<p>На ваш баланс вернётся ${units(p.listed)}. Предложение исчезнет с рынка.</p>`;
      break;
    case 'tokenize':
      name = 'Токенизация квартиры';
      content = `<p>${title}</p>${row('Цифровой паспорт', 'NFT № 1 · ERC-721')}${row('Выпуск долей', '1 000 AUR · ERC-20')}
        <p>Контракт сохранит NFT и начислит банку все доли. Повторный выпуск заблокирован.</p>`;
      submit = 'Выпустить токены';
      break;
    case 'start':
      name = 'Новый аукцион';
      content =
        field('units', `Размер пакета (доступно ${p.shares} AUR)`, Math.min(p.shares, 100), p.shares) +
        field('price', 'Стартовая цена пакета, ₽', 2400000) +
        field('step', 'Шаг, ₽', 50000) +
        field('minutes', 'Длительность, от 1 до 43 200 минут', 60, 43200);
      submit = 'Открыть торги';
      break;
    case 'finish':
      name = 'Перейти к итогам';
      content = `<p>Часы учебной сети перейдут к сроку окончания торгов (${date(a.end)}). Контракт завершит раунд.</p>
        <p>${a.leader !== null ? `${person(a.leader).name} получит ${units(a.units)}, банк получит ${money(a.price)}.` : 'Ставок нет. Весь пакет вернётся банку.'}</p>`;
      submit = 'Подвести итоги';
      break;
    case 'demo':
    case 'reset':
      name = action === 'demo' ? 'Вернуть демосценарий' : 'Начать с нуля';
      content = `<p class="error">Текущая цепочка, все сделки и балансы участников будут удалены без возможности восстановления.</p><p>${action === 'demo' ? 'Новая сеть откроется с готовым аукционом и шестью ставками.' : 'В новой сети останется только контракт. Начните с выпуска NFT и долей.'}</p>
        <label class="consent"><input type="checkbox" required> Подтверждаю сброс учебной сети</label>`;
      submit = 'Создать новую сеть';
      break;
  }
  openModal(
    name,
    `<form id="transaction">${content}<p role="alert" class="error" id="err"></p>
    <button class="gold wide" type="submit">${submit}</button>${button('close', '', 'Отмена', 'link wide')}</form>`,
  );
  const form = $('#transaction');
  const recalc = () => {
    if (!$('#total')) return;
    const total = Number(form.elements.units.value) * Number(params.price || form.elements.price.value);
    $('#total').innerHTML = row('Итого', money(total));
  };
  recalc();
  form.oninput = recalc;
  form.onsubmit = async (ev) => {
    ev.preventDefault();
    if (busy) return;
    const values = Object.fromEntries([...new FormData(form)].map(([k, v]) => [k, Number(v)]));
    if (action === 'buy' && values.units * params.price > p.money) {
      $('#err').textContent = 'Недостаточно средств.';
      return;
    }
    busy = true;
    const send = form.querySelector('[type=submit]');
    send.disabled = true;
    send.textContent = 'Подтверждение...';
    try {
      const data = await api('/api/action', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Aurum': 'local' },
        body: JSON.stringify({ ...params, ...values }),
      });
      modal.close();
      bidValue = null;
      if (['reset', 'demo', 'start', 'finish', 'tokenize'].includes(action)) location.hash = 'auction';
      if (action === 'list') location.hash = 'market';
      apply(data);
      toast(`Операция подтверждена · Блок № ${data.events[0].block}`);
    } catch (err) {
      $('#err').textContent = err.message;
      send.disabled = false;
      send.textContent = submit;
    } finally {
      busy = false;
    }
  };
}
async function api(url, opts) {
  let r;
  try {
    r = await fetch(url, opts);
  } catch {
    throw new Error('Нет соединения с сервером AURUM.');
  }
  if (!r.headers.get('content-type')?.includes('application/json'))
    throw new Error('Ошибка сервера. Обновите страницу.');
  const result = await r.json();
  if (!r.ok) throw new Error(result.error || 'Ошибка запроса');
  return result;
}
function apply(data) {
  offset = data.now * 1000 - Date.now();
  if (state?.revision !== data.revision) {
    state = data;
    bidValue = null;
    render();
  }
}
async function refresh() {
  if (loading || busy) return;
  loading = true;
  const version = state?.revision;
  try {
    const data = await api('/api/state');
    if (!busy && version === state?.revision) apply(data);
    $('#warning').hidden = true;
  } catch (err) {
    $('#warning').hidden = false;
    console.error(err);
  } finally {
    loading = false;
  }
}
async function copy(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast('Скопировано в буфер обмена');
  } catch {
    openModal('Скопируйте значение', `<code>${value}</code>`);
  }
}
document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('[data-do]');
  if (!btn || busy) return;
  const cmd = btn.dataset.do,
    id = Number(btn.dataset.id);
  if (cmd === 'help') {
    help();
    return;
  }
  if (cmd === 'close') {
    modal.close();
    return;
  }
  if (!state) return;
  switch (cmd) {
    case 'profile':
      chooseUser();
      break;
    case 'actor':
      actor = id;
      sessionStorage.setItem('aurum-account', actor);
      modal.close();
      bidValue = null;
      render();
      toast(me().name + ' · ' + (actor ? 'Покупатель' : 'Продавец'));
      break;
    case 'wallet':
      wallet();
      break;
    case 'prev':
      photos(slide - 1);
      break;
    case 'next':
      photos(slide + 1);
      break;
    case 'photo':
      photos(id);
      break;
    case 'zoom':
      openModal('Фотографии квартиры', gallery(true), 'lightbox');
      break;
    case 'fav':
      localStorage.setItem('aurum-fav-' + actor, liked() ? '0' : '1');
      toast(liked() ? 'Лот добавлен в избранное' : 'Лот убран из избранного');
      render();
      break;
    case 'share':
      copy(location.origin + '/#auction');
      break;
    case 'copy':
      copy(btn.dataset.copy);
      break;
    case 'plus':
    case 'minus':
      changeBid(bidValue + (cmd === 'plus' ? 1 : -1) * state.auction.step);
      break;
    case 'tab':
      detail = btn.dataset.tab;
      $('.details').outerHTML = details();
      break;
    case 'auction':
    case 'market':
    case 'portfolio':
    case 'chain':
      modal.close();
      location.hash = cmd;
      break;
    case 'block':
      block(id);
      break;
    case 'verify': {
      const result = $('#verified');
      try {
        const v = await api('/api/blocks/' + id);
        result.className = v.ok ? 'success' : 'error';
        result.textContent = v.ok
          ? 'Квитанция и связь с предыдущим блоком подтверждены.'
          : 'Проверка не пройдена.';
      } catch (e) {
        result.textContent = e.message;
      }
      break;
    }
    default:
      transaction(cmd, id);
  }
});
document.addEventListener('input', (ev) => {
  if (ev.target.id === 'bidInput') {
    const digits = ev.target.value.replace(/\D/g, '').slice(0, 10);
    bidValue = Number(digits);
    ev.target.value = digits ? num(bidValue) : '';
    $('[data-do="minus"]').disabled = bidValue <= minBid();
  }
});
document.addEventListener('change', (ev) => {
  if (ev.target.id === 'filter') {
    filter = ev.target.value;
    render();
  }
});
document.addEventListener('keydown', (ev) => {
  if (!modal.open || !modal.classList.contains('lightbox')) return;
  if (ev.key === 'ArrowRight') photos(slide + 1);
  if (ev.key === 'ArrowLeft') photos(slide - 1);
});
let touchStart;
document.addEventListener(
  'touchstart',
  (e) => {
    touchStart = e.target.closest('.photo') ? e.touches[0].clientX : null;
  },
  { passive: true },
);
document.addEventListener(
  'touchend',
  (e) => {
    if (touchStart == null) return;
    const delta = e.changedTouches[0].clientX - touchStart;
    if (Math.abs(delta) > 50) photos(slide - Math.sign(delta));
  },
  { passive: true },
);
modal.addEventListener('cancel', (e) => {
  if (busy) e.preventDefault();
});
modal.addEventListener('click', (e) => {
  if (!busy && e.target === modal) {
    const r = modal.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) modal.close();
  }
});
window.addEventListener('hashchange', () => {
  modal.close();
  if (state) render();
  window.scrollTo(0, 0);
});
setInterval(timer, 1000);
setInterval(refresh, 4000);
refresh();
