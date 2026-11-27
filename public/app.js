(() => {
  const { h, ic, toast, dialog, confirmDlg, api, parseDay, fmt, initials, daysUntil, hydrateIcons, wireMenus } = UI;
  const $ = (id) => document.getElementById(id);
  const show = (el, on) => el.classList.toggle('hidden', !on);
  const normCode = (c) => String(c || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');

  const NAV = [
    { page: 'home', label: 'Overview', icon: 'home' },
    { page: 'pick', label: 'My Secret Santa', icon: 'gift' },
    { page: 'messages', label: 'Messages', icon: 'message' },
    { page: 'help', label: 'How it works', icon: 'info' },
  ];
  const LUNCH = { veg: 'Veg', nonveg: 'Non-veg', skip: 'Skipping lunch' };

  const params = new URLSearchParams(location.search);
  let urlRoom = normCode(params.get('room'));
  let inviteToken = params.get('invite') || '';

  let status = null; // the signed-in room (public status)
  let me = null;
  let roomInfo = null; // the room shown on the sign-in screen
  let view = null;
  let page = 'home';
  let chatTab = 'giftee';
  let animating = false;

  function showView(v) {
    view = v;
    ['landingView', 'createView', 'signinView', 'appView'].forEach((id) => show($(id), id === v + 'View'));
    window.scrollTo(0, 0);
  }

  // ---------- unread counts (remembered per browser) ----------
  const seenKey = (t) => `ss-seen-${status && status.code}-${me && me.email}-${t}`;
  const theirs = (t) => ((me && me.chat[t]) || []).filter((m) => !m.mine).length;
  const getSeen = (t) => {
    try {
      return Number(localStorage.getItem(seenKey(t)) || 0);
    } catch {
      return 0;
    }
  };
  const markSeen = (t) => {
    try {
      localStorage.setItem(seenKey(t), String(theirs(t)));
    } catch {}
  };
  const unread = (t) => Math.max(0, theirs(t) - getSeen(t));

  // ---------- navigation ----------
  function buildNav() {
    const make = (container) => {
      container.replaceChildren();
      NAV.forEach((n) => {
        const a = h('a', { class: 'side-item', href: '#' + n.page, 'data-nav': n.page, title: n.label }, ic(n.icon, 20), h('span', { class: 'side-text' }, n.label));
        if (n.page === 'messages') a.append(h('span', { class: 'side-badge hidden', 'data-badge': 'messages' }));
        container.append(a);
      });
    };
    make($('sideNav'));
    make($('bottomNav'));
    $('sideNav').append(
      h('div', { class: 'side-foot hidden', id: 'sideOrganiser' }, h('div', { class: 'side-sep' }), h('a', { class: 'side-item', href: '/admin', title: 'Organiser console' }, ic('shield', 20), h('span', { class: 'side-text' }, 'Organiser console')))
    );
  }

  function go(p) {
    page = NAV.some((n) => n.page === p) ? p : 'home';
    document.querySelectorAll('[data-page]').forEach((s) => show(s, s.dataset.page === page));
    document.querySelectorAll('[data-nav]').forEach((a) => (a.dataset.nav === page ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    document.querySelector('.app-main').scrollTop = 0;
    if (page === 'messages' && me) {
      markSeen(chatTab);
      renderChat();
      renderBadges();
    }
  }
  window.addEventListener('hashchange', () => {
    const hsh = location.hash.slice(1);
    if (view === 'app') return go(hsh);
    if (hsh === 'create') openCreate();
    else if (view === 'create' && !hsh) showView('landing');
  });
  document.addEventListener('click', (e) => {
    const g = e.target.closest('[data-go]');
    if (g) {
      location.hash = g.dataset.go;
      document.querySelectorAll('[data-menu-panel]').forEach((p) => p.classList.add('hidden'));
    }
    const v = e.target.closest('[data-view]');
    if (v) {
      e.preventDefault();
      if (v.dataset.view === 'create') openCreate();
      else {
        history.replaceState(null, '', '/');
        showView('landing');
      }
    }
  });

  // ---------- dates ----------
  function keyDates(s) {
    const items = [];
    items.push({
      icon: 'userPlus',
      when: s.signupCloses ? `${fmt.day(s.signupStart)} – ${fmt.day(fmt.endDay(s.signupCloses))}` : `From ${fmt.day(s.signupStart)}`,
      what: 'Join the room',
      active: s.signupState === 'open',
      done: s.signupState === 'closed',
    });
    if (s.pick.start) {
      items.push({
        icon: 'gift',
        when: `From ${fmt.day(s.pick.start)}`,
        what: 'Pick your name, before exchange day',
        active: s.pick.open,
        done: s.pick.state === 'ended',
      });
    }
    const ev = parseDay(s.eventDate);
    if (ev) {
      const d = daysUntil(ev);
      items.push({ icon: 'party', when: fmt.day(ev), what: s.eventNote || 'Gift exchange', active: d === 0, done: d < 0 });
    }
    return items;
  }
  function countdownText(s) {
    const ev = parseDay(s.eventDate);
    if (!ev) return null;
    const d = daysUntil(ev);
    if (d > 1) return `${d} days to go`;
    if (d === 1) return 'Tomorrow!';
    if (d === 0) return "It's today! 🎉";
    return 'That’s a wrap. Thanks for joining!';
  }
  const emailPlaceholder = (s) => (s && s.allowedDomains && s.allowedDomains.length ? 'you@' + s.allowedDomains[0] : 'you@company.com');

  // ======================================================================
  // Landing + create
  // ======================================================================
  $('codeForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const code = normCode($('roomCode').value);
    if (code.length !== 6) return toast('Room codes are 6 letters and numbers, like K7P2QD.', 'err');
    inviteToken = '';
    openRoom(code);
  });

  const TZS = ['Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Tokyo', 'Australia/Sydney', 'Europe/London', 'Europe/Berlin', 'Europe/Paris', 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'UTC'];
  const isoDay = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const addDays = (n) => {
    const d = new Date();
    d.setDate(d.getDate() + n);
    return d;
  };

  function openCreate() {
    if (location.hash !== '#create') history.replaceState(null, '', '/#create');
    const ALIAS = { 'Asia/Calcutta': 'Asia/Kolkata', 'Asia/Saigon': 'Asia/Ho_Chi_Minh', 'Asia/Katmandu': 'Asia/Kathmandu' };
    const rawTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Kolkata';
    const tz = ALIAS[rawTz] || rawTz;
    const sel = $('cTz');
    if (!sel.options.length) {
      [...new Set([tz, ...TZS])].forEach((z) => sel.append(h('option', { value: z }, z.replace(/_/g, ' '))));
      sel.value = tz;
      $('cEvent').value = `Secret Santa ${new Date().getFullYear()}`;
      $('cJoinStart').value = isoDay(addDays(0));
      $('cJoinEnd').value = isoDay(addDays(6));
      $('cPickStart').value = isoDay(addDays(7));
      $('cDate').value = isoDay(addDays(14));
    }
    showView('create');
  }

  $('cInDraw').addEventListener('change', (e) => show($('cLunchWrap'), e.target.checked));

  $('createForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const btn = $('createBtn');
    btn.disabled = true;
    const lunch = document.querySelector('input[name="cLunch"]:checked');
    try {
      const res = await api('/api/rooms', {
        teamName: $('cTeam').value,
        eventName: $('cEvent').value,
        budget: $('cBudget').value,
        eventNote: $('cNote').value,
        joinStart: $('cJoinStart').value,
        joinEnd: $('cJoinEnd').value,
        pickStart: $('cPickStart').value,
        eventDate: $('cDate').value,
        timezone: $('cTz').value,
        allowedDomains: $('cDomain').value,
        joinMode: document.querySelector('input[name="cJoin"]:checked').value,
        name: $('cName').value,
        email: $('cEmail').value,
        password: $('cPass').value,
        confirm: $('cConfirm').value,
        inDraw: $('cInDraw').checked,
        lunch: lunch ? lunch.value : '',
      });
      const codeBox = h('div', { class: 'room-ready' }, h('div', { class: 't-caption faint' }, 'Room code'), h('div', { class: 'room-code-big' }, res.code), h('div', { class: 'secret-box', style: 'font-size:13px;letter-spacing:0;font-family:inherit' }, h('span', { style: 'overflow-wrap:anywhere' }, res.link)));
      const copy = h('button', { class: 'btn btn-secondary btn-sm', type: 'button' }, ic('copy', 14), 'Copy link');
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(res.link);
          copy.lastChild.textContent = 'Copied';
        } catch {}
      };
      codeBox.querySelector('.secret-box').append(copy);
      await dialog({ title: 'Your room is ready 🎉', body: 'Share the code or link with your team, or send email invites from the organiser console.', content: codeBox, confirmText: 'Open organiser console', hideCancel: true });
      location.href = '/admin#invites';
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // ======================================================================
  // A room's sign-in / sign-up screen
  // ======================================================================
  async function openRoom(code) {
    try {
      roomInfo = await api(`/api/rooms/${code}${inviteToken ? '?invite=' + encodeURIComponent(inviteToken) : ''}`);
    } catch (err) {
      toast(err.message, 'err');
      history.replaceState(null, '', '/');
      $('roomCode').value = code;
      return showView('landing');
    }
    const qs = `?room=${roomInfo.code}${inviteToken ? '&invite=' + encodeURIComponent(inviteToken) : ''}`;
    if (location.search !== qs) history.replaceState(null, '', '/' + qs);
    renderSignin();
    showView('signin');
  }

  function setAuthTab(t) {
    document.querySelectorAll('[data-auth]').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.auth === t)));
    show($('signupForm'), t === 'signup');
    show($('signinForm'), t === 'signin');
  }
  document.querySelectorAll('[data-auth]').forEach((b) => b.addEventListener('click', () => setAuthTab(b.dataset.auth)));

  document.querySelectorAll('input[name="available"]').forEach((r) =>
    r.addEventListener('change', () => {
      const yes = r.value === 'yes';
      show($('yesFields'), yes);
      $('signupBtn').textContent = yes ? 'Sign me up' : 'Submit';
    })
  );

  function renderSignin() {
    const s = roomInfo;
    document.title = `${s.eventName} · ${s.teamName}`;
    $('siTeam').textContent = s.teamName || 'Holiday gift exchange';
    $('siEvent').textContent = s.eventName;
    $('siLead').textContent = [s.eventNote, s.budget ? 'Budget: ' + s.budget : ''].filter(Boolean).join(' · ') || 'Sign up, pick a name on picking day, and make a teammate’s day.';
    $('siRoom').replaceChildren(ic('key', 14), `Room ${s.code}`, s.organiserName ? ` · organised by ${s.organiserName}` : '');

    const list = $('siDates');
    list.replaceChildren();
    keyDates(s).forEach((k) =>
      list.append(
        h('div', { class: 'signin-date' + (k.active ? ' active' : '') + (k.done ? ' done' : '') }, h('span', { class: 'ic-wrap' }, ic(k.icon, 18)), h('div', {}, h('div', { class: 'when' }, k.when), h('div', { class: 'what' }, k.what + (k.active ? ' · now' : ''))))
      )
    );

    $('email').placeholder = $('lEmail').placeholder = emailPlaceholder(s);
    const inv = s.invite;
    show($('inviteBanner'), !!inv);
    if (inv) {
      $('inviteText').textContent = inv.accepted ? `You've already joined as ${inv.email}. Sign in below.` : `You're invited! Sign up with ${inv.email}.`;
      $('email').value = inv.email;
      $('email').readOnly = true;
      $('lEmail').value = inv.email;
    } else {
      $('email').readOnly = false;
    }

    const open = s.signupState === 'open';
    const notYet = s.signupState === 'not-started';
    const inviteOnlyBlocked = s.joinMode === 'invite' && !inv;
    show($('signupBody'), open && !inviteOnlyBlocked);
    const dom = s.allowedDomains.length ? ` Use your @${s.allowedDomains.join(' or @')} email.` : '';
    $('signupSub').textContent = notYet
      ? `Joining opens on ${fmt.longDay(s.signupStart)}. Come back then!`
      : !open
      ? 'Sign-ups for this room are closed. Already joined? Use Sign in. Missed it? Contact your organiser.'
      : inviteOnlyBlocked
        ? 'This room is invite-only. Use the link in your invitation email, or ask your organiser for an invite.'
        : `${s.signupCloses ? 'Joining closes ' + fmt.day(fmt.endDay(s.signupCloses)) + '.' : ''}${dom}`;
    setAuthTab((!open && !notYet) || (inv && inv.accepted) ? 'signin' : 'signup');
  }

  $('signupForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const avail = document.querySelector('input[name="available"]:checked');
    if (!avail) return toast('Let us know if you are available on the day.', 'err');
    const lunch = document.querySelector('input[name="lunch"]:checked');
    const btn = $('signupBtn');
    btn.disabled = true;
    try {
      const data = await api(`/api/rooms/${roomInfo.code}/signup`, {
        available: avail.value,
        name: $('name').value,
        email: $('email').value,
        lunch: lunch ? lunch.value : '',
        password: $('password').value,
        confirm: $('confirm').value,
        invite: inviteToken,
      });
      if (data.stored) {
        await enterApp();
        toast(`${data.message} You're signed in.${data.emailed ? ' A confirmation email is on its way. Check Spam or Promotions if you don’t see it.' : ''}`);
      } else {
        toast(data.message);
      }
    } catch (err) {
      toast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('signinForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
      await api(`/api/rooms/${roomInfo.code}/login`, { email: $('lEmail').value, password: $('lPassword').value });
      e.target.reset();
      await enterApp();
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // ======================================================================
  // Signed-in app
  // ======================================================================
  function kpi(iconName, k, v, sub, small) {
    return h('div', { class: 'kpi' }, h('span', { class: 'kpi-ic' }, ic(iconName, 20)), h('div', {}, h('div', { class: 'kpi-k' }, k), h('div', { class: 'kpi-v' + (small ? ' sm' : '') }, v), sub ? h('div', { class: 'kpi-sub' }, sub) : null));
  }

  function renderHome() {
    const s = status;
    const first = me.name.split(' ')[0];
    $('hmTeam').textContent = s.teamName || 'Secret Santa';
    $('hmTitle').textContent = `Welcome, ${first}`;
    $('hmSub').textContent = !me.inDraw
      ? "You're organising this room. Open the organiser console to invite people and run the event."
      : me.recipient
        ? "You've picked your name. Now for the fun part: the gift!"
        : me.pick.open
          ? 'Picking is open. Head to My Secret Santa to pick your name.'
          : "You're in the draw. Picking unlocks soon.";

    const ev = parseDay(s.eventDate);
    $('heroEyebrow').textContent = s.eventName;
    $('heroTitle').textContent = me.mySanta ? `Your Secret Santa was ${me.mySanta} 🎉` : countdownText(s) || s.eventName;
    $('heroText').textContent = ev ? `${fmt.longDay(ev)}${s.eventNote ? ' · ' + s.eventNote : ''}` : s.eventNote || '';
    const meta = $('heroMeta');
    meta.replaceChildren();
    if (s.budget) meta.append(h('span', { class: 'hero-pill' }, ic('wallet', 16), 'Budget ' + s.budget));
    meta.append(h('span', { class: 'hero-pill' }, ic('users', 16), s.pick.open ? `${s.pickedCount}/${s.participantCount} picked` : `${s.participantCount} taking part`));
    if (me.inDraw && me.pick.open && !me.recipient) meta.append(h('a', { class: 'btn btn-accent btn-sm', href: '#pick' }, ic('gift', 16), 'Pick my name'));
    else if (me.recipient && !me.giftReady) meta.append(h('a', { class: 'btn btn-accent btn-sm', href: '#pick' }, ic('gift', 16), 'You’re gifting ' + me.recipient.name.split(' ')[0]));
    else if (me.organiser) meta.append(h('a', { class: 'btn btn-accent btn-sm', href: '/admin' }, ic('shield', 16), 'Organiser console'));

    const st = me.pick.state;
    const pickV = !me.inDraw ? 'Not in draw' : me.recipient ? 'Picked ✓' : me.pick.open ? 'Open now' : st === 'ended' ? 'Closed' : 'Opens soon';
    const pickSub = !me.inDraw ? 'Organising only' : me.recipient ? fmt.dt(me.pickedAt) : me.pick.open && me.pick.end ? 'Before ' + fmt.day(me.pick.end) : me.pick.start ? fmt.day(me.pick.start) : '';
    const msgs = unread('giftee') + unread('santa');
    $('kpis').replaceChildren(
      kpi('gift', 'Your pick', pickV, pickSub, true),
      kpi('checkCircle', 'Your gift', me.giftReady ? 'Ready 🎁' : me.recipient ? 'Not ready' : '–', me.recipient ? 'Bought & wrapped?' : me.inDraw ? 'Pick a name first' : '', true),
      kpi('utensils', 'Lunch', LUNCH[me.lunch] || 'Not set', 'Change in My details', true),
      kpi('message', 'Messages', msgs ? `${msgs} new` : 'None new', 'Anonymous hints', true)
    );

    const cl = $('checklist');
    cl.replaceChildren();
    const row = (done, t, d, action) =>
      cl.append(h('li', { class: done ? 'done' : '' }, h('span', { class: 'check-ic' }, ic(done ? 'check' : 'clock', 14, 2.5)), h('div', { class: 'grow' }, h('div', { class: 't' }, t), h('div', { class: 'd' }, d)), action || null));
    if (me.organiser) row(s.participantCount >= 3, 'Invite your team', `${s.participantCount} in the draw so far`, h('a', { class: 'btn btn-secondary btn-sm', href: '/admin#invites' }, 'Invite'));
    row(!!me.lunch, 'Choose your lunch', me.lunch ? LUNCH[me.lunch] : 'Let us know what you’d like');
    if (me.inDraw) {
      row(!!me.recipient, 'Pick your name', me.recipient ? `You're gifting ${me.recipient.name}` : me.pick.open ? 'Picking is open now' : me.pick.start ? `Unlocks ${fmt.day(me.pick.start)}` : 'Unlocks soon', !me.recipient && me.pick.open ? h('a', { class: 'btn btn-accent btn-sm', href: '#pick' }, 'Pick now') : null);
      if (me.recipient) row(!!me.hint, 'Write your reveal clue', me.hint ? 'Ready for the guessing game' : 'The team guesses your giftee from it', !me.hint ? h('a', { class: 'btn btn-secondary btn-sm', href: '#pick' }, 'Write') : null);
      row(!!me.giftReady, 'Get your gift ready', me.giftReady ? 'Bought and wrapped' : s.budget ? `Budget ${s.budget}` : 'Buy and wrap your gift', me.recipient && !me.giftReady ? h('a', { class: 'btn btn-secondary btn-sm', href: '#pick' }, 'Update') : null);
    }
    row(ev && daysUntil(ev) < 0, 'Exchange day', ev ? fmt.day(ev) : 'See key dates');

    const tl = $('timeline');
    tl.replaceChildren();
    keyDates(s).forEach((k) => tl.append(h('li', { class: k.active ? 'active' : k.done ? 'done' : '' }, h('span', { class: 'dot' }), h('div', { class: 'when' }, k.when), h('div', { class: 'what' }, k.what + (k.active ? ' · now' : '')))));

    $('dName').textContent = me.name;
    $('dEmail').textContent = me.email;
    $('dSigned').textContent = fmt.dt(me.signedUpAt);
    if (document.activeElement !== $('myLunch')) $('myLunch').value = me.lunch || '';
    show($('withdrawWrap'), me.canWithdraw);
  }

  function renderPick() {
    $('tipBudget').textContent = status.budget ? `The budget is ${status.budget}.` : 'Keep it fair for everyone.';
    if (me.recipient) {
      show($('pickStage'), false);
      show($('revealWrap'), true);
      if (!animating) {
        show($('shuffle'), false);
        show($('revealBody'), true);
      }
      $('rName').textContent = me.recipient.name;
      $('rWhen').textContent = `Picked ${fmt.dt(me.pickedAt)} · 🤫 keep it a secret`;
      $('giftReady').checked = !!me.giftReady;
      renderClue();
      return;
    }
    show($('pickStage'), true);
    show($('revealWrap'), false);
    const st = me.pick.state;
    const btn = $('pickBtn');
    show(btn, me.inDraw);
    btn.disabled = !me.pick.open;
    $('pickIcon').replaceChildren(ic(!me.inDraw ? 'shield' : me.pick.open ? 'gift' : 'lock', 28));
    if (!me.inDraw) {
      $('pickTitle').textContent = "You're organising this one";
      $('pickText').textContent = "You're not in the draw, so there's no name to pick. Want to join in? Turn it on for yourself in the organiser console before picking starts.";
    } else if (me.pick.open) {
      $('pickTitle').textContent = 'Ready to pick?';
      $('pickText').textContent = `Picking is open until exchange day${me.pick.end ? ' (' + fmt.day(me.pick.end) + ')' : ''}. You only get one pick, and it's final.`;
    } else if (st === 'ended') {
      $('pickTitle').textContent = 'Picking has closed';
      $('pickText').textContent = 'Please contact your organiser.';
    } else {
      $('pickTitle').textContent = 'Picking opens soon';
      $('pickText').textContent = me.pick.start ? `The button unlocks on ${fmt.longDay(me.pick.start)}. Check back then!` : 'Your organiser will switch it on soon.';
    }
  }

  function animateReveal() {
    animating = true;
    show($('shuffle'), true);
    show($('revealBody'), false);
    const icons = ['🎄', '🎁', '⭐', '🦌', '❄️', '🔔', '🍪', '☃️'];
    let n = 0;
    const t = setInterval(() => {
      $('shuffle').textContent = Array.from({ length: 3 }, () => icons[Math.floor(Math.random() * icons.length)]).join('');
      if (++n > 18) {
        clearInterval(t);
        animating = false;
        show($('shuffle'), false);
        show($('revealBody'), true);
      }
    }, 110);
  }

  function renderChat() {
    const c = me.chat;
    const any = c.giftee !== null || c.santa !== null;
    show($('chatLocked'), !any);
    show($('chatWrap'), any);
    if (!any) return;
    if (chatTab === 'giftee' && c.giftee === null) chatTab = 'santa';
    if (chatTab === 'santa' && c.santa === null) chatTab = 'giftee';
    $('tabGiftee').disabled = c.giftee === null;
    $('tabSanta').disabled = c.santa === null;
    $('tabGiftee').setAttribute('aria-selected', String(chatTab === 'giftee'));
    $('tabSanta').setAttribute('aria-selected', String(chatTab === 'santa'));
    $('tabSanta').title = c.santa === null ? "Your Secret Santa hasn't picked yet" : '';

    const log = $('chatLog');
    const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
    const msgs = c[chatTab] || [];
    log.replaceChildren();
    if (!msgs.length) {
      log.append(
        h('div', { class: 'chat-empty' }, ic('message', 28),
          h('p', {}, chatTab === 'giftee'
            ? `No messages yet. Ask ${me.recipient.name.split(' ')[0]} what they'd like. They'll only see "Your Secret Santa".`
            : 'No messages yet. Your Secret Santa can ask you for hints here, and you can drop them a hint too.'))
      );
    }
    msgs.forEach((m) =>
      log.append(h('div', { class: 'bubble ' + (m.mine ? 'mine' : 'theirs') }, h('div', { class: 'who' }, m.mine ? 'You' : chatTab === 'giftee' ? me.recipient.name : 'Your Secret Santa 🎅'), h('div', { class: 'text' }, m.text), h('div', { class: 'at' }, fmt.dt(m.at))))
    );
    if (atBottom || !msgs.length) log.scrollTop = log.scrollHeight;
    $('chatNote').textContent = chatTab === 'giftee'
      ? `You're writing to ${me.recipient.name} as "Your Secret Santa". Your name stays hidden.`
      : "You're writing to your Secret Santa. They know who you are, but you don't know who they are.";
  }

  function renderBadges() {
    const g = unread('giftee');
    const s = unread('santa');
    document.querySelectorAll('[data-badge="messages"]').forEach((b) => {
      b.textContent = g + s;
      show(b, g + s > 0);
    });
    $('bGiftee').textContent = g;
    show($('bGiftee'), g > 0 && !(page === 'messages' && chatTab === 'giftee'));
    $('bSanta').textContent = s;
    show($('bSanta'), s > 0 && !(page === 'messages' && chatTab === 'santa'));
  }

  document.querySelectorAll('[data-chat]').forEach((t) =>
    t.addEventListener('click', () => {
      chatTab = t.dataset.chat;
      markSeen(chatTab);
      renderChat();
      renderBadges();
    })
  );

  $('chatForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('chatText').value.trim();
    if (!text) return;
    try {
      me = (await api('/api/me/messages', { thread: chatTab, text })).me;
      $('chatText').value = '';
      markSeen(chatTab);
      renderChat();
      $('chatLog').scrollTop = $('chatLog').scrollHeight;
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  function renderApp() {
    document.title = `${status.eventName} · ${status.teamName}`;
    $('shTeam').textContent = status.teamName ? '· ' + status.teamName : '';
    $('avInitials').textContent = $('avInitials2').textContent = initials(me.name);
    $('mnName').textContent = me.name;
    $('mnEmail').textContent = me.email;
    $('mnCode').textContent = status.code;
    show($('consoleBtn'), me.organiser);
    show($('sideOrganiser'), me.organiser);
    renderHome();
    renderPick();
    if (page === 'messages') markSeen(chatTab);
    renderChat();
    renderBadges();
  }

  async function enterApp() {
    const s = await api('/api/session');
    if (!s.room || !s.me) return false;
    status = s.room;
    me = s.me;
    history.replaceState(null, '', `/?room=${status.code}${location.hash || ''}`);
    inviteToken = '';
    showView('app');
    renderApp();
    go(location.hash.slice(1) || 'home');
    return true;
  }

  async function refresh() {
    if (view !== 'app') return;
    try {
      const s = await api('/api/session');
      if (!s.room || !s.me) return location.reload();
      status = s.room;
      me = s.me;
      renderApp();
    } catch {
      /* transient */
    }
  }

  // ---------- actions ----------
  $('logoutBtn').addEventListener('click', async () => {
    const code = status && status.code;
    await api('/api/logout', {});
    me = null;
    status = null;
    toast('Signed out.');
    if (code) openRoom(code);
    else showView('landing');
  });

  $('copyCode').addEventListener('click', async () => {
    const link = `${location.origin}/?room=${status.code}`;
    try {
      await navigator.clipboard.writeText(link);
      toast('Room link copied.');
    } catch {
      toast(link);
    }
  });

  $('pickBtn').addEventListener('click', async () => {
    const ok = await confirmDlg('Ready to pick?', "You only get one pick, and it's final. You'll never draw yourself.", { confirmText: 'Pick my name' });
    if (!ok) return;
    $('pickBtn').disabled = true;
    try {
      const data = await api('/api/me/pick', {});
      const fresh = !data.alreadyPicked;
      me = data.me;
      if (fresh) animating = true;
      renderApp();
      if (fresh) {
        animating = false;
        animateReveal();
      }
    } catch (err) {
      toast(err.message, 'err');
      $('pickBtn').disabled = !(me && me.pick.open);
    }
  });

  function renderClue() {
    const ta = $('clueText');
    if (document.activeElement !== ta && !clueDirty) ta.value = me.hint || '';
    ta.disabled = !!me.hintLocked;
    $('clueBtn').disabled = !!me.hintLocked;
    $('clueIntro').textContent = me.hintLocked
      ? 'The reveal is over, so clues are locked.'
      : `On exchange day your clue appears on the big screen and the team tries to guess who it describes. Describe ${me.recipient.name.split(' ')[0]} without giving it away!`;
    $('clueChip').textContent = me.hint ? 'Saved ✓' : 'Not written';
    $('clueChip').className = 'chip ' + (me.hint ? 'chip-success' : 'chip-attention');
    $('clueCount').textContent = `${ta.value.length} / 200 · don't give the name away!`;
  }
  let clueDirty = false;
  $('clueText').addEventListener('input', () => {
    clueDirty = true;
    $('clueCount').textContent = `${$('clueText').value.length} / 200 · don't give the name away!`;
  });
  $('clueForm').addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = $('clueText').value.trim();
    if (me.recipient && text.toLowerCase().includes(me.recipient.name.split(' ')[0].toLowerCase())) {
      if (!(await confirmDlg('That gives it away!', `Your clue mentions "${me.recipient.name.split(' ')[0]}". The team is meant to guess. Save it anyway?`, { confirmText: 'Save anyway' }))) return;
    }
    try {
      me = (await api('/api/me/hint', { hint: text }, 'PUT')).me;
      clueDirty = false;
      renderClue();
      renderHome();
      toast(text ? 'Clue saved. Get ready for the guessing game! 🕵️' : 'Clue cleared.');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('giftReady').addEventListener('change', async (e) => {
    try {
      me = (await api('/api/me/gift-ready', { ready: e.target.checked }, 'PUT')).me;
      renderHome();
      toast(e.target.checked ? 'Marked your gift as ready 🎁' : 'Gift marked as not ready.');
    } catch (err) {
      e.target.checked = !e.target.checked;
      toast(err.message, 'err');
    }
  });

  $('myLunch').addEventListener('change', async (e) => {
    try {
      me = (await api('/api/me/lunch', { lunch: e.target.value }, 'PUT')).me;
      renderHome();
      toast('Lunch preference saved.');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  $('withdrawBtn').addEventListener('click', async () => {
    const ok = await confirmDlg('Withdraw from Secret Santa?', 'Your sign-up will be deleted. You can join again while sign-ups are open.', { confirmText: 'Withdraw', danger: true });
    if (!ok) return;
    try {
      const code = status.code;
      await api('/api/me/withdraw', {});
      me = null;
      toast('You have left this room.');
      openRoom(code);
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // ---------- boot ----------
  async function boot() {
    hydrateIcons();
    buildNav();
    wireMenus();
    let s = { room: null, me: null };
    try {
      s = await api('/api/session');
    } catch {}
    const sameRoom = s.room && (!urlRoom || urlRoom === s.room.code);
    if (s.me && sameRoom && !inviteToken) return enterApp();
    if (urlRoom) return openRoom(urlRoom);
    if (location.hash === '#create') return openCreate();
    if (s.me && s.room) return enterApp();
    try {
      const info = await api('/api/platform-info');
      show($('createLink'), info.allowRoomCreation);
    } catch {}
    showView('landing');
  }
  boot();

  setInterval(() => {
    if (view === 'app' && !animating && document.visibilityState === 'visible' && !document.querySelector('dialog[open]')) refresh();
  }, 20000);

  // ---------- snow ----------
  (function snow() {
    const canvas = $('snow');
    const ctx = canvas.getContext('2d');
    let on = !window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    try {
      const saved = localStorage.getItem('ss-snow');
      if (saved !== null) on = saved === '1';
    } catch {}
    let flakes = [];
    let raf = null;
    const resize = () => {
      canvas.width = innerWidth;
      canvas.height = innerHeight;
      flakes = Array.from({ length: Math.min(60, Math.floor(innerWidth / 24)) }, () => ({ x: Math.random() * canvas.width, y: Math.random() * canvas.height, r: 1 + Math.random() * 2.4, s: 0.3 + Math.random() * 0.8, d: Math.random() * Math.PI * 2 }));
    };
    const tick = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'rgba(157, 36, 73, 0.16)';
      flakes.forEach((f) => {
        f.y += f.s;
        f.d += 0.01;
        f.x += Math.sin(f.d) * 0.4;
        if (f.y > canvas.height + 5) {
          f.y = -5;
          f.x = Math.random() * canvas.width;
        }
        ctx.beginPath();
        ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
        ctx.fill();
      });
      raf = requestAnimationFrame(tick);
    };
    const apply = () => {
      $('snowToggle').setAttribute('aria-pressed', String(on));
      $('snowToggle').style.color = on ? 'var(--accent)' : 'var(--ink-faint)';
      cancelAnimationFrame(raf);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      if (on) tick();
    };
    addEventListener('resize', resize);
    $('snowToggle').addEventListener('click', () => {
      on = !on;
      try {
        localStorage.setItem('ss-snow', on ? '1' : '0');
      } catch {}
      apply();
    });
    resize();
    apply();
  })();
})();
