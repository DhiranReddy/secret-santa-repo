(() => {
  const $ = (id) => document.getElementById(id);
  const show = (el, on) => el.classList.toggle('hidden', !on);
  const STAGES = ['stGiver', 'stClue', 'stReveal'];

  let order = [];
  let idx = 0; // which pair
  let step = 0; // 0 = Santa, 1 = clue, 2 = revealed
  let started = false;
  let busy = false; // drumroll running
  let timer = null;

  let guessSecs = 20;
  try {
    const saved = localStorage.getItem('ss-guess-secs');
    if (saved !== null) guessSecs = Number(saved);
  } catch {}
  $('timerSel').value = String(guessSecs);
  $('timerSel').addEventListener('change', (e) => {
    guessSecs = Number(e.target.value);
    try {
      localStorage.setItem('ss-guess-secs', String(guessSecs));
    } catch {}
    e.target.blur();
    if (step === 1) startTimer();
  });

  function hideAll() {
    ['msgBox', 'intro', 'finale', ...STAGES].forEach((id) => show($(id), false));
  }

  function message(title, text, link) {
    hideAll();
    show($('msgBox'), true);
    $('msgTitle').textContent = title;
    $('msgText').textContent = text;
    if (link) {
      const a = document.createElement('a');
      a.href = link;
      a.textContent = ' Open the console →';
      $('msgText').append(a);
    }
  }

  async function load(random) {
    const res = await fetch('/api/admin/reveal' + (random ? '?random=1' : ''), { credentials: 'same-origin' });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 || res.status === 403) return message('🔒 Organisers only', 'Sign in to your room as an organiser first.', '/');
    if (!res.ok) return message('Not ready yet', data.error || 'Could not load the draw.', '/admin');
    $('evName').textContent = data.eventName || 'Secret Santa';
    $('teamName').textContent = (data.teamName ? data.teamName + ' · ' : '') + 'Grand reveal';
    document.title = 'Grand Reveal · ' + (data.teamName || data.eventName || 'Secret Santa');
    order = data.order;
    idx = 0;
    step = 0;
    started = false;
    const clues = order.filter((o) => o.hint).length;
    $('introTitle').textContent = 'Guess the giftee!';
    $('introText').textContent = `${order.length} Secret Santas. ${clues ? `${clues} of them wrote a clue about their giftee. ` : ''}Read the clue, shout your best guess, then we reveal the answer.`;
    render();
  }

  function stopTimer() {
    clearInterval(timer);
    timer = null;
  }

  function startTimer() {
    stopTimer();
    const t = $('timer');
    show(t, guessSecs > 0);
    if (!guessSecs) return;
    const total = guessSecs;
    let left = total;
    const arc = $('timerArc');
    const C = 263.9;
    const paint = () => {
      $('timerNum').textContent = left;
      arc.style.strokeDashoffset = String(C * (1 - left / total));
      t.classList.toggle('urgent', left <= 3);
    };
    paint();
    timer = setInterval(() => {
      left--;
      if (left <= 0) {
        left = 0;
        paint();
        stopTimer();
        $('guessLine').textContent = "⏰ Time's up! Lock in your final answer…";
        $('revealBtn').classList.add('ready');
        return;
      }
      paint();
    }, 1000);
  }

  function renderTrail() {
    const t = $('trail');
    t.replaceChildren();
    const upto = started ? (step === 2 ? idx : idx - 1) : -1;
    for (let i = 0; i <= upto && i < order.length; i++) {
      const s = document.createElement('span');
      const b = document.createElement('b');
      b.textContent = order[i].receiver;
      s.append(document.createTextNode(order[i].giver + ' → '), b);
      t.append(s);
    }
  }

  function render() {
    stopTimer();
    hideAll();
    if (!order.length) return message('No pairs yet', 'Nobody is in the draw.');
    const done = idx >= order.length;
    $('progress').textContent = !started ? `${order.length} Santas` : done ? `${order.length} / ${order.length}` : `${idx + 1} / ${order.length}`;
    renderTrail();
    if (!started) return show($('intro'), true);
    if (done) {
      show($('finale'), true);
      burst(260);
      return;
    }
    const cur = order[idx];
    if (step === 0) {
      show($('stGiver'), true);
      $('kick1').textContent = `🎅 Secret Santa #${idx + 1}`;
      $('giver1').textContent = cur.giver;
      $('toClueBtn').textContent = cur.hint ? 'Show the clue 🕵️' : 'Take a guess 🕵️';
    } else if (step === 1) {
      show($('stClue'), true);
      $('giver2a').textContent = cur.giver;
      const clue = $('clueText');
      clue.textContent = cur.hint || `No clue this time. ${cur.giver} is keeping it mysterious! Who do you think it is?`;
      clue.classList.toggle('none', !cur.hint);
      $('guessLine').textContent = 'Shout your guesses! 🗣️';
      $('revealBtn').classList.toggle('ready', !guessSecs);
      startTimer();
    } else {
      show($('stReveal'), true);
      $('giver3').textContent = cur.giver;
      $('receiver').textContent = cur.receiver;
      $('clueRecap').textContent = cur.hint ? `“${cur.hint}”` : '';
      const nxt = order[idx + 1];
      $('nextUp').textContent = nxt ? `${cur.receiver}, you're the next Santa! 🎅` : 'And that completes the circle! 🎉';
      $('nextBtn').textContent = nxt ? 'Next Santa →' : 'Finish 🎉';
    }
  }

  // drumroll, then the name
  function doReveal() {
    if (busy) return;
    busy = true;
    stopTimer();
    const cur = order[idx];
    hideAll();
    show($('stReveal'), true);
    $('giver3').textContent = cur.giver;
    $('clueRecap').textContent = '';
    $('nextUp').textContent = '';
    show($('nextBtn'), false);
    const r = $('receiver');
    r.className = 'receiver spinning';
    const names = order.map((o) => o.receiver);
    let n = 0;
    const step2 = () => {
      r.textContent = names[Math.floor(Math.random() * names.length)];
      if (++n < 22) return setTimeout(step2, 45 + n * n * 0.55);
      r.textContent = cur.receiver;
      r.className = 'receiver pop';
      busy = false;
      step = 2;
      show($('nextBtn'), true);
      burst(170);
      render();
      r.className = 'receiver pop';
    };
    step2();
  }

  function advance() {
    if (busy) return;
    if (!started) {
      started = true;
      step = 0;
      return render();
    }
    if (idx >= order.length) return;
    if (step === 0) {
      step = 1;
      return render();
    }
    if (step === 1) return doReveal();
    idx++;
    step = 0;
    render();
  }

  function back() {
    if (busy) return;
    if (!started) return;
    if (idx >= order.length) {
      idx = order.length - 1;
      step = 2;
    } else if (step > 0) {
      step = step === 2 ? 1 : 0;
    } else if (idx > 0) {
      idx--;
      step = 2;
    } else {
      started = false;
    }
    render();
  }

  $('startBtn').onclick = advance;
  $('toClueBtn').onclick = advance;
  $('revealBtn').onclick = advance;
  $('nextBtn').onclick = advance;
  $('prevBtn').onclick = back;
  $('restartBtn').onclick = () => {
    idx = 0;
    step = 0;
    started = false;
    render();
  };
  $('againBtn').onclick = $('restartBtn').onclick;
  $('randomBtn').onclick = () => {
    if (started && idx > 0 && !confirm('Start over from a random person?')) return;
    load(true);
  };
  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  };
  $('fsBtn').onclick = fullscreen;

  document.addEventListener('keydown', (e) => {
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target.tagName)) return;
    if (e.key === ' ' || e.key === 'Enter' || e.key === 'ArrowRight' || e.key === 'PageDown') {
      e.preventDefault();
      if (e.target.tagName === 'BUTTON') e.target.blur();
      advance();
    } else if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
      e.preventDefault();
      back();
    } else if (e.key.toLowerCase() === 'f') {
      fullscreen();
    }
  });

  // ---------- confetti ----------
  const canvas = $('confetti');
  const ctx = canvas.getContext('2d');
  let parts = [];
  let running = false;
  const colors = ['#f4b942', '#ffffff', '#f28b9b', '#ffdb70', '#fde7c2', '#e94b6a'];
  const resize = () => {
    canvas.width = innerWidth;
    canvas.height = innerHeight;
  };
  addEventListener('resize', resize);
  resize();
  function burst(count) {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    for (let i = 0; i < count; i++) {
      parts.push({ x: canvas.width / 2 + (Math.random() - 0.5) * canvas.width * 0.5, y: canvas.height * 0.45, vx: (Math.random() - 0.5) * 16, vy: -Math.random() * 15 - 4, w: 6 + Math.random() * 6, h: 8 + Math.random() * 8, rot: Math.random() * Math.PI, vr: (Math.random() - 0.5) * 0.3, c: colors[Math.floor(Math.random() * colors.length)], life: 0 });
    }
    if (!running) {
      running = true;
      requestAnimationFrame(tick);
    }
  }
  function tick() {
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    parts.forEach((p) => {
      p.vy += 0.35;
      p.vx *= 0.99;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      p.life++;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.c;
      ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
      ctx.restore();
    });
    parts = parts.filter((p) => p.y < canvas.height + 40 && p.life < 400);
    if (parts.length) requestAnimationFrame(tick);
    else {
      running = false;
      ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
  }

  load(false);
})();
