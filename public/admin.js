(() => {
  const { h, ic, toast, dialog, confirmDlg, secretDlg, api, parseDay, fmt, initials, daysUntil, hydrateIcons, wireMenus } = UI;
  const $ = (id) => document.getElementById(id);
  const show = (el, on) => el.classList.toggle('hidden', !on);

  const NAV = [
    { page: 'overview', label: 'Dashboard', icon: 'dashboard' },
    { page: 'participants', label: 'Participants', icon: 'users' },
    { page: 'invites', label: 'Invites', icon: 'mail' },
    { page: 'rules', label: 'Pairing rules', icon: 'link' },
    { page: 'settings', label: 'Settings', icon: 'sliders' },
  ];
  const LUNCH = { veg: 'Veg', nonveg: 'Non-veg', skip: 'Skipping' };
  const FILTERS = {
    all: () => true,
    unpicked: (r) => r.inDraw && !r.pickedAt,
    giftNotReady: (r) => r.pickedAt && !r.giftReady,
    noHint: (r) => r.pickedAt && !r.hint,
  };
  const TZS = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'UTC'];

  let data = null;
  let page = 'overview';
  let filter = 'all';
  let formDirty = false;

  async function call(url, opts = {}) {
    try {
      return await api(url, opts.body, opts.method);
    } catch (e) {
      if (e.status === 401 || e.status === 403) showLogin(e.message);
      throw e;
    }
  }

  // ---------- shell ----------
  function buildNav() {
    const make = (c) => {
      c.replaceChildren();
      NAV.forEach((n) => {
        const a = h('a', { class: 'side-item', href: '#' + n.page, 'data-nav': n.page, title: n.label }, ic(n.icon, 20), h('span', { class: 'side-text' }, n.label));
        if (n.page === 'participants') a.append(h('span', { class: 'side-badge hidden', 'data-badge': 'people' }));
        c.append(a);
      });
    };
    make($('sideNav'));
    make($('bottomNav'));
    $('sideNav').append(
      h('div', { class: 'side-foot' },
        h('div', { class: 'side-sep' }),
        h('a', { class: 'side-item', href: '/admin/reveal', target: '_blank', rel: 'noopener', title: 'Grand reveal' }, ic('sparkles', 20), h('span', { class: 'side-text' }, 'Grand reveal')),
        h('a', { class: 'side-item', href: '/', title: 'Participant view' }, ic('external', 20), h('span', { class: 'side-text' }, 'Participant view')))
    );
  }
  function go(p) {
    page = NAV.some((n) => n.page === p) ? p : 'overview';
    document.querySelectorAll('[data-page]').forEach((s) => show(s, s.dataset.page === page));
    document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    const m = document.querySelector('.app-main');
    if (m) m.scrollTop = 0;
  }
  window.addEventListener('hashchange', () => go(location.hash.slice(1)));

  function showLogin(msg) {
    show($('loginView'), true);
    show($('dashView'), false);
    if (msg && /organiser/i.test(msg)) {
      $('loginTitle').textContent = 'Organisers only';
      $('loginSub').textContent = 'You are signed in as a participant. Ask your organiser to make you a co-organiser, or sign in with an organiser account.';
    }
  }
  function showDash() {
    show($('loginView'), false);
    show($('dashView'), true);
  }

  // ---------- helpers ----------
  function kpi(iconName, k, v, sub, pct) {
    return h('div', { class: 'kpi' }, h('span', { class: 'kpi-ic' }, ic(iconName, 20)), h('div', { style: 'flex:1' }, h('div', { class: 'kpi-k' }, k), h('div', { class: 'kpi-v' }, v), sub ? h('div', { class: 'kpi-sub' }, sub) : null, pct === undefined ? null : h('div', { class: 'progress kpi-bar' }, h('span', { style: `width:${pct}%` }))));
  }
  const pctOf = (n, t) => (t ? Math.round((n / t) * 100) : 0);
  function stateChip(state, id) {
    const map = { open: ['chip-success', 'Open'], closed: ['chip-failed', 'Closed'], 'not-started': ['chip-attention', 'Not started'], ended: ['', 'Ended'] };
    const [cls, txt] = map[state] || ['', state];
    const c = h('span', { class: 'chip ' + cls }, txt);
    if (id) c.id = id;
    return c;
  }
  async function copy(text, msg) {
    try {
      await navigator.clipboard.writeText(text);
      toast(msg || 'Copied.');
    } catch {
      secretDlg('Copy this', 'Your browser blocked the clipboard. Select and copy:', text);
    }
  }
  const drawnRows = () => data.rows.filter((r) => r.inDraw);

  // ---------- overview ----------
  function renderOverview() {
    const s = data.status;
    const rows = drawnRows();
    const picked = rows.filter((r) => r.pickedAt).length;
    const ready = rows.filter((r) => r.giftReady).length;
    const ev = parseDay(s.eventDate);
    const pending = data.invites.filter((i) => !i.acceptedAt).length;

    $('ovTeam').textContent = s.teamName;
    $('ovSub').textContent = [s.eventName, ev && fmt.longDay(ev), s.eventNote].filter(Boolean).join(' · ');
    const d = ev ? daysUntil(ev) : null;
    $('kpis').replaceChildren(
      kpi('users', 'In the draw', String(rows.length), s.signupState === 'open' ? 'Joining open' : s.signupState === 'not-started' ? 'Joining opens ' + fmt.day(s.signupStart) : 'Joining closed'),
      kpi('gift', 'Picked', `${picked} / ${rows.length}`, `${rows.length - picked} still to pick`, pctOf(picked, rows.length)),
      kpi('checkCircle', 'Gifts ready', `${ready} / ${picked}`, 'Of those who picked', pctOf(ready, picked)),
      kpi('mail', 'Invites', `${data.invites.length - pending} / ${data.invites.length}`, pending ? `${pending} not joined yet` : 'All joined', pctOf(data.invites.length - pending, data.invites.length)),
      kpi('calendar', 'Exchange day', d === null ? '–' : d > 0 ? `${d} days` : d === 0 ? 'Today!' : 'Done', ev ? fmt.day(ev) : '')
    );

    const att = $('attention');
    att.replaceChildren();
    const todo = rows
      .map((r) => {
        if (s.pick.open && !r.pickedAt) return { r, t: 'Hasn’t picked yet', i: 'clock' };
        if (r.pickedAt && !r.hint) return { r, t: 'No reveal clue yet', i: 'sparkles' };
        if (r.pickedAt && !r.giftReady) return { r, t: 'Gift not ready', i: 'gift' };
        if (!r.lunch) return { r, t: 'No lunch choice', i: 'utensils' };
        return null;
      })
      .filter(Boolean);
    const more = todo.length - 5;
    todo.splice(5);
    if (!todo.length) {
      att.append(h('li', { class: 'done' }, h('span', { class: 'check-ic' }, ic('check', 14, 2.5)), h('div', { class: 'grow' }, h('div', { class: 't' }, rows.length ? 'All caught up' : 'Nobody has joined yet'), h('div', { class: 'd' }, rows.length ? 'Nobody needs chasing right now.' : 'Send invites to get started.')), rows.length ? null : h('a', { class: 'btn btn-secondary btn-sm', href: '#invites' }, 'Invite')));
    }
    todo.forEach(({ r, t, i }) => att.append(h('li', {}, h('span', { class: 'avatar', style: 'width:28px;height:28px;font-size:11px' }, initials(r.name)), h('div', { class: 'grow' }, h('div', { class: 't' }, r.name), h('div', { class: 'd' }, t)), h('span', { class: 'check-ic', style: 'background:var(--warn-soft);color:var(--warn)' }, ic(i, 13)))));
    if (more > 0) att.append(h('li', {}, h('a', { class: 'btn btn-tertiary btn-sm', href: '#participants', style: 'margin-left:30px' }, `+ ${more} more`)));

    const lc = (k) => data.rows.filter((r) => r.lunch === k).length;
    $('statusKv').replaceChildren(
      h('dt', {}, 'Room code'), h('dd', {}, h('span', { class: 'code-text', style: 'font-size:15px' }, s.code)),
      h('dt', {}, 'Joining'), h('dd', {}, stateChip(s.signupState)),
      h('dt', {}, 'Picking'), h('dd', {}, stateChip(s.pick.state), ' ', h('span', { class: 'muted' }, s.pick.mode === 'auto' ? 'by dates' : 'set manually')),
      h('dt', {}, 'Draw'), h('dd', {}, data.drawCreatedAt ? `Created ${fmt.dt(data.drawCreatedAt)}` : h('span', { class: 'muted' }, 'Not created yet')),
      h('dt', {}, 'Clues'), h('dd', {}, `${rows.filter((r) => r.hint).length} / ${picked} written`),
      h('dt', {}, 'Lunch'), h('dd', {}, `${lc('veg')} veg · ${lc('nonveg')} non-veg · ${lc('skip')} skip`),
      h('dt', {}, 'Reveal'), h('dd', {}, data.settings.revealToAll ? h('span', { class: 'chip chip-success' }, 'Shown to everyone') : h('span', { class: 'muted' }, 'Hidden'))
    );

    const ros = $('runOfShow');
    ros.replaceChildren();
    const items = [{ when: `${fmt.day(s.signupStart)} – ${s.signupCloses ? fmt.day(fmt.endDay(s.signupCloses)) : '…'}`, what: 'Joining window: invite people', active: s.signupState === 'open', done: s.signupState === 'closed' }];
    if (s.pick.start) items.push({ when: `${fmt.day(s.pick.start)} – ${fmt.day(fmt.endDay(s.pick.end))}`, what: 'Picking window', active: s.pick.open, done: s.pick.state === 'ended' });
    if (ev) {
      const dd = daysUntil(ev);
      items.push({ when: fmt.day(new Date(ev.getTime() - 86400000)), what: 'Download Excel, check gifts and lunch', active: dd === 1, done: dd < 1 });
      items.push({ when: fmt.day(ev), what: 'Grand reveal on the big screen', active: dd === 0, done: dd < 0 });
    }
    items.forEach((k) => ros.append(h('li', { class: k.active ? 'active' : k.done ? 'done' : '' }, h('span', { class: 'dot' }), h('div', { class: 'when' }, k.when), h('div', { class: 'what' }, k.what))));
  }

  // ---------- participants ----------
  function renderParticipants() {
    const rows = data.rows;
    const dr = drawnRows();
    const picked = dr.filter((r) => r.pickedAt).length;
    $('ptSub').textContent = `${rows.length} joined · ${dr.length} in the draw · ${picked} picked · ${dr.filter((r) => r.hint).length} clues · ${dr.filter((r) => r.giftReady).length} gifts ready`;
    const notPicked = dr.filter((r) => !r.pickedAt).length;
    document.querySelectorAll('[data-badge="people"]').forEach((b) => {
      b.textContent = notPicked;
      show(b, data.status.pick.open && notPicked > 0);
    });
    $('drawInfo').replaceChildren(
      ic(data.drawCreatedAt ? 'shield' : 'info', 18),
      h('div', {}, data.drawCreatedAt ? `Draw created ${fmt.dt(data.drawCreatedAt)}. Matches stay hidden until you turn on "Show matches", in case anyone can see your screen.` : 'No draw yet. It is created automatically when the first person picks.')
    );
    $('remindBtn').disabled = !data.smtpEnabled;
    $('remindBtn').title = data.smtpEnabled ? '' : 'Email sending is not set up on this server. Use Copy emails instead.';

    const q = $('search').value.trim().toLowerCase();
    const reveal = $('showMatches').checked;
    const tbody = $('rows');
    tbody.replaceChildren();
    const list = rows.filter(FILTERS[filter]).filter((r) => !q || r.name.toLowerCase().includes(q) || r.email.includes(q));
    list.forEach((r) => {
      const tags = [r.role === 'organiser' ? h('span', { class: 'chip chip-teal', style: 'margin-left:6px' }, 'Organiser') : null, !r.inDraw ? h('span', { class: 'chip', style: 'margin-left:6px' }, 'Not in draw') : null];
      tbody.append(
        h('tr', {},
          h('td', { class: 'cell-person' }, h('div', { class: 'person' }, h('span', { class: 'avatar' }, initials(r.name)), h('div', {}, h('div', { class: 'n' }, r.name, ...tags), h('div', { class: 'e' }, r.email)))),
          h('td', { class: 'nowrap', 'data-label': 'Lunch' }, LUNCH[r.lunch] || h('span', { class: 'faint' }, 'Not set')),
          h('td', { class: 'nowrap muted', 'data-label': 'Joined' }, fmt.dt(r.signedUpAt)),
          h('td', { class: 'nowrap', 'data-label': 'Picked' }, !r.inDraw ? h('span', { class: 'faint' }, '–') : r.pickedAt ? h('span', { class: 'chip chip-success', title: fmt.dt(r.pickedAt) }, ic('check', 12, 3), 'Picked') : h('span', { class: 'chip' }, 'Not yet')),
          h('td', { class: 'nowrap', 'data-label': 'Gift' }, !r.pickedAt ? h('span', { class: 'faint' }, '–') : r.giftReady ? h('span', { class: 'chip chip-success' }, '🎁 Ready') : h('span', { class: 'chip chip-attention' }, 'Not ready')),
          h('td', { class: 'nowrap', 'data-label': 'Clue' }, !r.pickedAt ? h('span', { class: 'faint' }, '–') : r.hint ? h('span', { class: 'chip chip-success', title: reveal ? r.hint : 'Turn on "Show matches" to read clues' }, ic('sparkles', 12), 'Written') : h('span', { class: 'chip chip-attention' }, 'Missing')),
          h('td', { class: 'nowrap', 'data-label': 'Gives gift to' }, !r.giftsTo ? h('span', { class: 'faint' }, '–') : reveal ? h('span', { style: 'font-weight:600' }, r.giftsTo) : h('span', { class: 'faint', title: 'Turn on "Show matches"' }, '••••••')),
          h('td', { class: 'actions' }, h('button', { class: 'btn btn-secondary btn-xs', onclick: () => manage(r) }, ic('sliders', 14), 'Manage'))
        )
      );
    });
    if (!list.length) tbody.append(h('tr', {}, h('td', { colspan: '8' }, h('div', { class: 'empty' }, ic('users', 28), h('div', {}, rows.length ? 'Nobody matches this view.' : 'No one has joined yet. Send some invites!')))));
  }

  async function manage(r) {
    const picked = data.rows.some((x) => x.pickedAt);
    const isMe = data.me && data.me.id === r.id;
    let action = null;
    const item = (key, icon, label, desc, opts = {}) =>
      h('button', { class: 'menu-item' + (opts.danger ? ' danger' : ''), type: 'button', disabled: opts.disabled, title: opts.title || '', style: 'align-items:flex-start;padding:12px', onclick: (e) => { action = key; e.target.closest('dialog').querySelector('.dlg-foot .btn-primary').click(); } },
        ic(icon, 18), h('span', {}, h('b', { style: 'display:block;color:var(--ink)' }, label), h('span', { class: 't-caption' }, desc)));
    const content = h('div', { style: 'display:grid;gap:4px;margin-top:8px' },
      item('pin', 'key', 'Reset password', 'Create a temporary password to send them.'),
      r.role === 'organiser'
        ? item('member', 'user', 'Remove organiser role', 'They become a regular member.', { disabled: isMe && !data.platform, title: isMe ? "You can't demote yourself" : '' })
        : item('organiser', 'shield', 'Make co-organiser', 'They can open this console and manage the room.'),
      item(r.inDraw ? 'out' : 'in', r.inDraw ? 'x' : 'gift', r.inDraw ? 'Take out of the draw' : 'Add to the draw', r.inDraw ? 'They stay in the room but won’t give or receive a gift.' : 'They will give and receive a gift.', { disabled: picked, title: picked ? 'Picking has started. Reset the draw first.' : '' }),
      item('remove', 'trash', 'Remove from room', 'Deletes their account. A backup is saved first.', { danger: true, disabled: (picked && r.inDraw) || isMe, title: isMe ? "You can't remove yourself" : picked && r.inDraw ? 'Picking has started. Reset the draw first.' : '' })
    );
    const ok = await dialog({ title: r.name, body: r.email, content, confirmText: 'Close' });
    if (!ok || !action) return;
    try {
      if (action === 'pin') {
        const res = await call(`/api/admin/participants/${r.id}/reset-pin`, { method: 'POST' });
        await secretDlg('New password', `Send this to ${r.name} privately, along with the room code ${data.status.code}.`, res.pin);
      } else if (action === 'organiser' || action === 'member') {
        await call(`/api/admin/participants/${r.id}/role`, { method: 'PUT', body: { role: action } });
        toast(action === 'organiser' ? `${r.name} is now a co-organiser.` : `${r.name} is now a member.`);
      } else if (action === 'in' || action === 'out') {
        await call(`/api/admin/participants/${r.id}/draw`, { method: 'PUT', body: { inDraw: action === 'in' } });
        toast(action === 'in' ? `${r.name} is in the draw.` : `${r.name} is out of the draw.`);
      } else if (action === 'remove') {
        if (!(await confirmDlg(`Remove ${r.name}?`, 'They will be taken out of this room. A backup is saved first.', { confirmText: 'Remove', danger: true }))) return;
        await call(`/api/admin/participants/${r.id}`, { method: 'DELETE' });
        toast(`${r.name} removed.`);
      }
      load();
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  // ---------- invites ----------
  function renderInvites() {
    const s = data.status;
    $('emailChip').replaceChildren(data.smtpEnabled ? 'Email sending on' : 'Email not set up');
    $('emailChip').className = 'chip ' + (data.smtpEnabled ? 'chip-success' : 'chip-attention');
    $('inviteBtnText').textContent = data.smtpEnabled ? 'Send invites' : 'Create invite links';
    $('inviteHint').textContent = data.smtpEnabled ? 'Each person gets an email with their personal join link. Tell them to check Spam or Promotions if it doesn’t show up.' : 'Email sending isn’t set up on this server, so you’ll get links to copy and share yourself.';
    $('shareCode').textContent = s.code;
    $('shareLink').textContent = data.joinLink;
    $('shareNote').textContent = s.joinMode === 'invite' ? 'This room is invite-only: the code lets invited people sign in, but new people need an invite link.' : 'Anyone with this code or link can join until picking opens.';

    $('inviteCount').textContent = `${data.invites.filter((i) => i.acceptedAt).length} / ${data.invites.length} joined`;
    const tb = $('inviteRows');
    tb.replaceChildren();
    if (!data.invites.length) tb.append(h('tr', {}, h('td', { colspan: '3' }, h('div', { class: 'empty' }, ic('mail', 28), h('div', {}, 'No invites yet.')))));
    data.invites
      .slice()
      .sort((a, b) => (a.acceptedAt ? 1 : 0) - (b.acceptedAt ? 1 : 0) || a.email.localeCompare(b.email))
      .forEach((i) =>
        tb.append(
          h('tr', {},
            h('td', { class: 'cell-person' }, h('div', { class: 'person' }, h('span', { class: 'avatar' }, initials(i.email.split('@')[0].replace(/[._-]+/g, ' '))), h('div', {}, h('div', { class: 'n' }, i.email), h('div', { class: 'e' }, 'Invited ' + fmt.dt(i.createdAt))))),
            h('td', { class: 'nowrap', 'data-label': 'Status' }, i.acceptedAt ? h('span', { class: 'chip chip-success' }, ic('check', 12, 3), 'Joined') : i.sentAt ? h('span', { class: 'chip chip-info' }, 'Email sent') : h('span', { class: 'chip chip-attention' }, 'Not joined')),
            h('td', { class: 'actions' },
              i.acceptedAt ? null : h('button', { class: 'btn btn-tertiary btn-xs', onclick: () => copy(i.link, `Invite link for ${i.email} copied.`) }, ic('copy', 14), 'Copy link'),
              h('button', { class: 'btn btn-tertiary btn-xs text-danger', onclick: () => removeInvite(i) }, ic('x', 14), 'Remove'))
          )
        )
      );
  }

  async function removeInvite(i) {
    try {
      await call('/api/admin/invites', { method: 'DELETE', body: { email: i.email } });
      load();
    } catch (e) {
      toast(e.message, 'err');
    }
  }

  $('inviteForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('inviteBtn').disabled = true;
    try {
      const res = await call('/api/admin/invites', { method: 'POST', body: { emails: $('inviteEmails').value } });
      $('inviteEmails').value = '';
      await load();
      const parts = [];
      if (res.emailEnabled) parts.push(`${res.sent} invite email${res.sent === 1 ? '' : 's'} sent. Ask people to check Spam or Promotions too.`);
      else parts.push(`${res.added} invite link${res.added === 1 ? '' : 's'} ready.`);
      if (res.failed.length) parts.push(`Couldn't email: ${res.failed.join(', ')}.`);
      if (res.skipped.length) parts.push(`Skipped ${res.skipped.length}: ${res.skipped.map((s) => `${s.email} (${s.reason})`).join(', ')}.`);
      toast(parts.join(' '), res.failed.length ? 'err' : 'ok');
      if (!res.emailEnabled && res.links.length) {
        const text = res.links.map((l) => `${l.email}: ${l.link}`).join('\n');
        const box = h('textarea', { class: 'input', readonly: true, style: 'min-height:160px;font-size:12.5px' });
        box.value = text;
        const ok = await dialog({ title: 'Invite links', body: 'Email sending isn’t set up, so send these links yourself (Outlook, Teams, chat…). Each link is personal.', content: box, confirmText: 'Copy all', cancelText: 'Close' });
        if (ok) copy(text, 'All invite links copied.');
      }
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      $('inviteBtn').disabled = false;
    }
  });
  $('copyLink').addEventListener('click', () => copy(data.joinLink, 'Room link copied.'));

  // ---------- rules ----------
  function renderRules() {
    const sorted = drawnRows().slice().sort((a, b) => a.name.localeCompare(b.name));
    const fill = (sel) => {
      const keep = sel.value;
      sel.replaceChildren(...sorted.map((r) => h('option', { value: r.id }, r.name)));
      if (keep && sorted.some((r) => r.id === keep)) sel.value = keep;
    };
    fill($('exA'));
    fill($('exB'));
    if ($('exA').value === $('exB').value && sorted[1]) $('exB').value = sorted[1].id;
    const locked = data.rows.some((r) => r.pickedAt);
    show($('rulesLocked'), locked);
    $('exclForm').querySelectorAll('select, button').forEach((x) => (x.disabled = locked || sorted.length < 2));
    $('ruleCount').textContent = `${data.exclusions.length} rule${data.exclusions.length === 1 ? '' : 's'}`;
    const list = $('ruleList');
    list.replaceChildren();
    if (!data.exclusions.length) list.append(h('li', {}, h('div', { class: 'empty', style: 'width:100%;padding:24px' }, ic('link', 28), h('div', {}, 'No rules yet. Anyone can draw anyone.'))));
    data.exclusions.forEach((e) => list.append(h('li', {}, h('span', { class: 'check-ic' }, ic('unlink', 14)), h('div', { class: 'grow' }, h('div', { class: 't' }, `${e.aName}  ⟷  ${e.bName}`), h('div', { class: 'd' }, 'Won’t draw each other')), h('button', { class: 'btn btn-tertiary btn-xs', disabled: locked, onclick: () => removeRule(e) }, ic('x', 14), 'Remove'))));
  }
  async function removeRule(e) {
    try {
      await call('/api/admin/exclusions', { method: 'DELETE', body: { a: e.a, b: e.b } });
      toast('Rule removed.');
      load();
    } catch (err) {
      toast(err.message, 'err');
    }
  }
  $('exclForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await call('/api/admin/exclusions', { method: 'POST', body: { a: $('exA').value, b: $('exB').value } });
      toast('Rule added.');
      load();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // ---------- settings ----------
  function renderSettings() {
    const c = data.config;
    const p = data.status.pick;
    if (!formDirty) {
      const tz = $('sTz');
      if (!tz.options.length || ![...tz.options].some((o) => o.value === c.timezone)) {
        tz.replaceChildren(...[...new Set([c.timezone, ...TZS])].map((z) => h('option', { value: z }, z.replace(/_/g, ' '))));
      }
      $('sTeam').value = c.teamName;
      $('sEvent').value = c.eventName;
      $('sNote').value = c.eventNote;
      $('sBudget').value = c.budget;
      $('sJoinStart').value = c.joinStart;
      $('sJoinEnd').value = c.joinEnd;
      $('sPickStart').value = c.pickStart;
      $('sDate').value = c.eventDate;
      tz.value = c.timezone;
      $('sDomain').value = c.allowedDomains.join(', ');
      $('sJoin').value = c.joinMode;
    }
    $('pickChip').replaceWith(stateChip(p.state, 'pickChip'));
    document.querySelectorAll('#pickSeg button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.mode === p.mode)));
    $('pickNote').textContent = p.mode === 'auto' ? `Opens ${fmt.longDay(p.start)} and stays open until exchange day (${fmt.day(p.end)}).` : p.mode === 'open' ? 'Forced open. Ignores the dates. Sign-ups are closed.' : 'Forced closed. Nobody can pick.';
    $('revealToAll').checked = !!data.settings.revealToAll;
    $('signupsClosed').checked = !!data.settings.signupsClosed;
    $('dataNote').textContent = `Clears every pick, gift status and message. ${data.storage === 'redis' ? 'Saved in Upstash Redis' : 'Saved locally'}, with a backup daily and before any reset or removal.`;
  }

  $('roomForm').addEventListener('input', () => (formDirty = true));
  $('roomForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await call('/api/admin/room', {
        method: 'PUT',
        body: { teamName: $('sTeam').value, eventName: $('sEvent').value, eventNote: $('sNote').value, budget: $('sBudget').value, joinStart: $('sJoinStart').value, joinEnd: $('sJoinEnd').value, pickStart: $('sPickStart').value, eventDate: $('sDate').value, timezone: $('sTz').value, allowedDomains: $('sDomain').value, joinMode: $('sJoin').value },
      });
      formDirty = false;
      toast('Event details saved.');
      load();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  document.querySelectorAll('#pickSeg button').forEach((b) =>
    b.addEventListener('click', async () => {
      const mode = b.dataset.mode;
      if (mode === data.status.pick.mode) return;
      if (mode === 'open' && !(await confirmDlg('Open picking now?', 'Everyone in the draw can pick straight away, and sign-ups close.', { confirmText: 'Open picking' }))) return;
      if (mode === 'closed' && !(await confirmDlg('Close picking?', 'Nobody will be able to pick until you change this back.', { confirmText: 'Close picking', danger: true }))) return;
      try {
        await call('/api/admin/settings', { method: 'PUT', body: { pickMode: mode } });
        toast('Picking setting saved.');
        load();
      } catch (err) {
        toast(err.message, 'err');
      }
    })
  );

  const settingSwitch = (id, key, onMsg, offMsg, confirmOn) =>
    $(id).addEventListener('change', async (e) => {
      if (e.target.checked && confirmOn && !(await confirmDlg(confirmOn[0], confirmOn[1], { confirmText: 'Yes' }))) {
        e.target.checked = false;
        return;
      }
      try {
        await call('/api/admin/settings', { method: 'PUT', body: { [key]: e.target.checked } });
        toast(e.target.checked ? onMsg : offMsg);
        load();
      } catch (err) {
        e.target.checked = !e.target.checked;
        toast(err.message, 'err');
      }
    });
  settingSwitch('revealToAll', 'revealToAll', 'Participants can now see their Secret Santa.', 'Reveal hidden again.', ['Reveal everyone’s Secret Santa?', 'Every participant will see who their Secret Santa was. Only do this after the exchange.']);
  settingSwitch('signupsClosed', 'signupsClosed', 'Sign-ups closed.', 'Sign-ups reopened.');

  $('resetDrawBtn').addEventListener('click', async () => {
    if (!(await confirmDlg('Reset the draw?', "Everyone's pick, gift status and messages are cleared, and they'll need to pick again. A backup is saved first.", { confirmText: 'Reset draw', danger: true }))) return;
    try {
      await call('/api/admin/draw/reset', { method: 'POST' });
      toast('Draw reset. A new draw is created on the next pick.');
      load();
    } catch (e) {
      toast(e.message, 'err');
    }
  });

  // ---------- add manually ----------
  $('addBtn').addEventListener('click', async () => {
    const name = h('input', { class: 'input', type: 'text', maxlength: '60', placeholder: 'e.g. Priya Sharma' });
    const email = h('input', { class: 'input', type: 'email', maxlength: '120', placeholder: data.status.allowedDomains[0] ? 'name@' + data.status.allowedDomains[0] : 'name@company.com' });
    const lunch = h('select', { class: 'input' }, h('option', { value: 'veg' }, 'Veg'), h('option', { value: 'nonveg' }, 'Non-veg'), h('option', { value: 'skip' }, 'Skipping lunch'));
    const content = h('div', {}, h('label', { class: 'lbl' }, 'Full name'), name, h('label', { class: 'lbl' }, 'Email'), email, h('label', { class: 'lbl' }, 'Lunch'), lunch);
    setTimeout(() => name.focus(), 50);
    const ok = await dialog({ title: 'Add someone manually', body: "For late joiners. If picking has started, they're slotted into the draw without changing anyone who already picked. (Usually it's easier to send an invite.)", content, confirmText: 'Add' });
    if (!ok) return;
    try {
      const res = await call('/api/admin/participants', { method: 'POST', body: { name: name.value, email: email.value, lunch: lunch.value } });
      load();
      await secretDlg(`${name.value.trim()} added`, `${res.note} Send them the room code ${res.code} and this temporary password:`, res.password);
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // ---------- render / load ----------
  function render() {
    const s = data.status;
    document.title = `Organiser · ${s.eventName} · ${s.teamName}`;
    $('shTeam').textContent = '· ' + (s.teamName || 'Organiser');
    $('admInitials').textContent = $('admInitials2').textContent = initials(data.me.name);
    $('admName').textContent = data.me.name;
    $('admEmail').textContent = data.me.email || 'Platform owner';
    $('admCode').textContent = s.code;
    show($('platformLink'), data.platform);
    renderOverview();
    renderParticipants();
    renderInvites();
    renderRules();
    renderSettings();
  }
  async function load() {
    data = await call('/api/admin/data');
    showDash();
    render();
  }

  document.querySelectorAll('[data-export]').forEach((b) => b.addEventListener('click', () => (window.location.href = '/api/admin/export')));
  document.querySelectorAll('#filterSeg button').forEach((b) =>
    b.addEventListener('click', () => {
      filter = b.dataset.filter;
      document.querySelectorAll('#filterSeg button').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      renderParticipants();
    })
  );
  $('search').addEventListener('input', () => data && renderParticipants());
  $('showMatches').addEventListener('change', () => data && renderParticipants());

  document.querySelectorAll('[data-dd]').forEach((b) =>
    b.addEventListener('click', (e) => {
      e.stopPropagation();
      const dd = $(b.dataset.dd);
      const was = dd.classList.contains('open');
      document.querySelectorAll('.dd').forEach((d) => d.classList.remove('open'));
      if (!was) dd.classList.add('open');
    })
  );
  document.addEventListener('click', () => document.querySelectorAll('.dd').forEach((d) => d.classList.remove('open')));

  document.querySelectorAll('[data-copy]').forEach((b) =>
    b.addEventListener('click', () => {
      const list = data.rows.filter(FILTERS[b.dataset.copy]).map((r) => r.email);
      if (!list.length) return toast('No one in that group.');
      copy(list.join('; '), `Copied ${list.length} email${list.length === 1 ? '' : 's'}. Paste them into your email's To or BCC field.`);
    })
  );
  document.querySelectorAll('[data-remind]').forEach((b) =>
    b.addEventListener('click', async () => {
      const n = data.rows.filter(FILTERS[b.dataset.remind]).length;
      if (!n) return toast('No one in that group.');
      if (!(await confirmDlg('Send reminder email?', `This sends an email to ${n} ${n === 1 ? 'person' : 'people'}.`, { confirmText: 'Send' }))) return;
      try {
        const res = await call('/api/admin/remind', { method: 'POST', body: { target: b.dataset.remind } });
        toast(`Sent ${res.sent} email(s).${res.failed.length ? ' Failed: ' + res.failed.join(', ') : ''}`, res.failed.length ? 'err' : 'ok');
      } catch (err) {
        toast(err.message, 'err');
      }
    })
  );

  $('logoutBtn').addEventListener('click', async () => {
    await api(data && data.platform ? '/api/platform/logout' : '/api/logout', {});
    location.href = '/';
  });

  hydrateIcons();
  buildNav();
  wireMenus();
  go(location.hash.slice(1) || 'overview');
  load().catch(() => showLogin());
  setInterval(() => {
    const busy = document.activeElement && ['INPUT', 'SELECT', 'TEXTAREA'].includes(document.activeElement.tagName);
    if (!$('dashView').classList.contains('hidden') && !busy && !document.querySelector('dialog[open]')) load().catch(() => {});
  }, 30000);
})();
