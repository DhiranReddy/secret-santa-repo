'use strict';

/*
 * Festive HTML emails. Email clients (Gmail, Outlook, Apple Mail) ignore most
 * modern CSS, so these use tables and inline styles only. Every template also
 * returns a plain-text version.
 */

const C = {
  wine: '#3a0d1f',
  wine2: '#6e1429',
  cranberry: '#8e1b34',
  gold: '#f4b942',
  goldSoft: '#fdf3d7',
  cream: '#f6efe9',
  ink: '#2b1a20',
  soft: '#6b5b60',
  line: '#efe3db',
};
const FONT = "'Plus Jakarta Sans','Segoe UI',Roboto,Helvetica,Arial,sans-serif";

const esc = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

// ---------- building blocks ----------
function button(label, url) {
  return `
  <table role="presentation" cellpadding="0" cellspacing="0" border="0" align="center" style="margin:28px auto 8px;">
    <tr><td align="center" bgcolor="${C.gold}" style="border-radius:999px;box-shadow:0 6px 18px rgba(244,185,66,.35);">
      <a href="${esc(url)}" target="_blank" style="display:inline-block;padding:16px 38px;font-family:${FONT};font-size:17px;font-weight:800;color:${C.wine};text-decoration:none;border-radius:999px;">${esc(label)}</a>
    </td></tr>
  </table>`;
}

function details(rows) {
  const tr = rows
    .filter(([, , v]) => v)
    .map(
      ([icon, label, value], i, arr) => `
      <tr>
        <td width="44" valign="top" style="padding:14px 0 14px 18px;${i < arr.length - 1 ? `border-bottom:1px solid ${C.line};` : ''}font-size:22px;line-height:24px;">${icon}</td>
        <td valign="top" style="padding:14px 18px 14px 6px;${i < arr.length - 1 ? `border-bottom:1px solid ${C.line};` : ''}font-family:${FONT};">
          <div style="font-size:11px;letter-spacing:1.2px;text-transform:uppercase;font-weight:700;color:${C.soft};">${esc(label)}</div>
          <div style="font-size:16px;font-weight:700;color:${C.ink};margin-top:2px;">${esc(value)}</div>
        </td>
      </tr>`
    )
    .join('');
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:22px 0 4px;background:#fffaf6;border:1px solid ${C.line};border-radius:16px;border-collapse:separate;">
    ${tr}
  </table>`;
}

function codeTicket(code) {
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:18px 0 0;">
    <tr><td align="center" style="padding:16px;border:2px dashed ${C.gold};border-radius:16px;background:${C.goldSoft};font-family:${FONT};">
      <div style="font-size:11px;letter-spacing:1.6px;text-transform:uppercase;font-weight:700;color:${C.soft};">🎟️ Your room code</div>
      <div style="font-family:'Courier New',Consolas,monospace;font-size:30px;font-weight:700;letter-spacing:8px;color:${C.wine};margin-top:4px;">${esc(code)}</div>
    </td></tr>
  </table>`;
}

function steps(items) {
  return `
  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="margin:26px 0 0;">
    <tr><td style="font-family:${FONT};font-size:12px;letter-spacing:1.4px;text-transform:uppercase;font-weight:800;color:${C.cranberry};padding-bottom:10px;">How it works</td></tr>
    ${items
      .map(
        (t, i) => `
    <tr><td style="padding:6px 0;">
      <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
        <td width="30" valign="top" style="padding-top:1px;"><div style="width:30px;height:30px;line-height:30px;border-radius:50%;background:${C.wine};text-align:center;font-family:${FONT};font-size:13px;font-weight:800;color:${C.gold};">${i + 1}</div></td>
        <td valign="top" style="padding-left:12px;padding-top:5px;font-family:${FONT};font-size:14.5px;line-height:21px;color:${C.ink};">${t}</td>
      </tr></table>
    </td></tr>`
      )
      .join('')}
  </table>`;
}

function layout({ preheader, eyebrow, title, subtitle, body, footer }) {
  return `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="color-scheme" content="light only"><meta name="supported-color-schemes" content="light">
<title>${esc(title)}</title>
</head>
<body style="margin:0;padding:0;background:${C.cream};-webkit-text-size-adjust:100%;">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;color:transparent;">${esc(preheader)}&#8199;&#65279;&#847;&#8199;&#65279;&#847;&#8199;&#65279;&#847;</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="${C.cream}">
  <tr><td align="center" style="padding:28px 12px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:580px;">

      <!-- header -->
      <tr><td align="center" bgcolor="${C.wine2}" style="background:${C.wine2};background-image:linear-gradient(135deg,${C.wine} 0%,${C.wine2} 55%,${C.cranberry} 100%);border-radius:24px 24px 0 0;padding:34px 28px 30px;">
        <div style="font-size:30px;line-height:30px;letter-spacing:10px;">❄️🎁❄️</div>
        <div style="font-family:${FONT};font-size:12px;letter-spacing:2.4px;text-transform:uppercase;font-weight:800;color:${C.gold};margin-top:16px;">${esc(eyebrow)}</div>
        <div style="font-family:${FONT};font-size:32px;line-height:38px;font-weight:800;color:#ffffff;margin-top:8px;letter-spacing:-.5px;">${esc(title)}</div>
        ${subtitle ? `<div style="font-family:${FONT};font-size:16px;line-height:23px;color:#ffffffd9;color:#f3dfe3;margin-top:8px;">${esc(subtitle)}</div>` : ''}
      </td></tr>
      <!-- gold ribbon -->
      <tr><td height="6" bgcolor="${C.gold}" style="font-size:0;line-height:0;">&nbsp;</td></tr>

      <!-- body -->
      <tr><td bgcolor="#ffffff" style="background:#ffffff;border-radius:0 0 24px 24px;padding:30px 30px 34px;font-family:${FONT};font-size:15.5px;line-height:24px;color:${C.ink};">
        ${body}
      </td></tr>

      <!-- footer -->
      <tr><td align="center" style="padding:22px 18px 0;font-family:${FONT};font-size:12px;line-height:18px;color:${C.soft};">
        ${footer || ''}
        <div style="margin-top:8px;">🎅 Sent by <b style="color:${C.wine};">Secret Santa</b>. Spread the holiday cheer!</div>
      </td></tr>

    </table>
  </td></tr>
</table>
</body></html>`;
}

const linkFallback = (url) => `Button not working? Paste this link into your browser:<br><a href="${esc(url)}" style="color:${C.cranberry};word-break:break-all;">${esc(url)}</a>`;
const p = (html, extra = '') => `<p style="margin:0 0 14px;${extra}">${html}</p>`;

function eventRows(room, fmtDay) {
  const c = room.config;
  return [
    ['📅', 'Exchange day', `${fmtDay(c.eventDate, c.timezone)}${c.eventNote ? ' · ' + c.eventNote : ''}`],
    ['🎲', 'Picking opens', fmtDay(c.pickStart, c.timezone)],
    ['⏰', 'Join by', fmtDay(c.joinEnd, c.timezone)],
    ['💰', 'Gift budget', c.budget],
  ];
}

// ---------- templates ----------
function invite({ room, organiserName, link, fmtDay }) {
  const c = room.config;
  const from = organiserName || 'Your organiser';
  const subject = `🎁 You're invited to ${c.eventName}${c.teamName ? ' · ' + c.teamName : ''}`;
  const html = layout({
    preheader: `${from} has invited you to ${c.eventName}. Join in a minute and get ready for the grand reveal!`,
    eyebrow: c.teamName || 'Secret Santa',
    title: "You're invited! 🎅",
    subtitle: c.eventName,
    body:
      p(`Hi there 👋`) +
      p(`<b>${esc(from)}</b> is running a Secret Santa for <b>${esc(c.teamName || 'the team')}</b>, and you're on the nice list! 🎄`) +
      p(`Pick a secret giftee, ask them for hints anonymously, and get ready for the <b>grand reveal</b>, where everyone guesses who gifted whom.`, 'margin-bottom:0;') +
      details(eventRows(room, fmtDay)) +
      button('Join the Secret Santa →', link) +
      `<div style="text-align:center;font-size:12.5px;color:${C.soft};">This link is just for you. It fills in your email for you.</div>` +
      codeTicket(room.code) +
      steps([
        '<b>Join</b> with the button above. It takes about a minute.',
        `<b>Pick a name</b> from ${esc(fmtDay(c.pickStart, c.timezone))}. You'll never get yourself.`,
        '<b>Write a sneaky clue</b> about your giftee for the reveal game.',
        `<b>Bring your gift</b> on ${esc(fmtDay(c.eventDate, c.timezone))} and guess who's who! 🎉`,
      ]),
    footer: linkFallback(link),
  });
  const text =
    `You're invited to ${c.eventName}${c.teamName ? ' (' + c.teamName + ')' : ''}!\n\n` +
    `${from} has invited you to the team Secret Santa.\n\n` +
    `• Exchange day: ${fmtDay(c.eventDate, c.timezone)}${c.eventNote ? ' – ' + c.eventNote : ''}\n` +
    `• Picking opens: ${fmtDay(c.pickStart, c.timezone)}\n` +
    `• Join by: ${fmtDay(c.joinEnd, c.timezone)}\n` +
    (c.budget ? `• Budget: ${c.budget}\n` : '') +
    `\nJoin here: ${link}\nRoom code: ${room.code}\n\nHappy holidays! 🎅`;
  return { subject, html, text };
}

function joined({ room, name, link, fmtDay }) {
  const c = room.config;
  const first = String(name || '').split(' ')[0];
  const subject = `🎉 You're in, ${first}! ${c.eventName}`;
  const html = layout({
    preheader: `You've joined ${c.eventName}. Picking opens ${fmtDay(c.pickStart, c.timezone)}.`,
    eyebrow: c.teamName || 'Secret Santa',
    title: `You're in, ${first}! 🎉`,
    subtitle: c.eventName,
    body:
      p(`Welcome to the Secret Santa! Your spot is saved. Here's everything you need:`, 'margin-bottom:0;') +
      details(eventRows(room, fmtDay)) +
      p(`<b>What's next?</b> On <b>${esc(fmtDay(c.pickStart, c.timezone))}</b> the <i>Pick my name</i> button unlocks. Sign in, pick your giftee, and write a fun clue about them for the grand-reveal guessing game. 🕵️`, 'margin-top:22px;') +
      button('Open my Secret Santa →', link) +
      codeTicket(room.code) +
      p(`<span style="font-size:13px;color:${C.soft};">Sign in with the room code, your email and the password you chose.</span>`, 'margin:14px 0 0;text-align:center;'),
    footer: linkFallback(link),
  });
  const text =
    `You're in, ${first}!\n\nYou've joined ${c.eventName}${c.teamName ? ' (' + c.teamName + ')' : ''}.\n\n` +
    `• Room code: ${room.code}\n• Picking opens: ${fmtDay(c.pickStart, c.timezone)}\n• Exchange day: ${fmtDay(c.eventDate, c.timezone)}${c.eventNote ? ' – ' + c.eventNote : ''}\n` +
    (c.budget ? `• Budget: ${c.budget}\n` : '') +
    `\nSign in: ${link}\n\nHappy holidays! 🎅`;
  return { subject, html, text };
}

function reminder({ room, name, kind, link, fmtDay }) {
  const c = room.config;
  const first = String(name || '').split(' ')[0] || 'there';
  const ev = fmtDay(c.eventDate, c.timezone);
  const K = {
    unpicked: {
      subject: `⏰ ${first}, your Secret Santa name is waiting!`,
      title: 'Your giftee is waiting! 🎲',
      pre: `You haven't picked your Secret Santa name yet. Pick before ${ev}.`,
      body: p(`Hi ${esc(first)}, picking is open and <b>you haven't picked your name yet</b>. Someone's counting on their Secret Santa! 🎁`) + p(`Picking closes when exchange day starts (<b>${esc(ev)}</b>), so don't leave it too late.`),
      cta: 'Pick my name now →',
    },
    giftNotReady: {
      subject: `🎁 ${first}, is your Secret Santa gift ready?`,
      title: 'Gift check! 🎀',
      pre: `The exchange is on ${ev}. Tick "Gift ready" once it's wrapped.`,
      body: p(`Hi ${esc(first)}, the big day is coming: <b>${esc(ev)}</b>${c.eventNote ? ' · ' + esc(c.eventNote) : ''}.`) + p(`Once your gift is bought and wrapped${c.budget ? ' (budget ' + esc(c.budget) + ')' : ''}, tick <b>Gift ready</b> on your page so the organiser knows you're set.`),
      cta: 'Update my gift status →',
    },
    noHint: {
      subject: `🕵️ ${first}, write your grand-reveal clue!`,
      title: 'Time for a sneaky clue 🕵️',
      pre: 'Your clue goes on the big screen and the team guesses your giftee from it.',
      body: p(`Hi ${esc(first)}, at the <b>grand reveal</b> your clue appears on the big screen and everyone shouts their guesses before the answer is revealed.`) + p(`Write something fun about your giftee, <i>without</i> giving their name away. Think "first to the coffee machine every morning" ☕ or "secret karaoke legend" 🎤.`),
      cta: 'Write my clue →',
    },
    all: {
      subject: `🎄 Reminder: ${c.eventName} is coming up!`,
      title: 'Almost Secret Santa time! 🎄',
      pre: `${c.eventName} is on ${ev}.`,
      body: p(`Hi ${esc(first)}, just a friendly reminder that <b>${esc(c.eventName)}</b> is on <b>${esc(ev)}</b>${c.eventNote ? ' · ' + esc(c.eventNote) : ''}.`) + p(`Make sure you've picked your name, written your clue and wrapped your gift. See you at the grand reveal! 🎉`),
      cta: 'Open my Secret Santa →',
    },
  }[kind] || null;
  if (!K) throw new Error('Unknown reminder type');
  const html = layout({
    preheader: K.pre,
    eyebrow: c.teamName || 'Secret Santa',
    title: K.title,
    subtitle: c.eventName,
    body: K.body + details(eventRows(room, fmtDay)) + button(K.cta, link) + codeTicket(room.code),
    footer: linkFallback(link),
  });
  const text = `${K.title}\n\n${K.pre}\n\nRoom code: ${room.code}\nSign in: ${link}\n\nThanks! 🎅`;
  return { subject: K.subject, html, text };
}

module.exports = { invite, joined, reminder };
