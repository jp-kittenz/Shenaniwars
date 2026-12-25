import { settle } from '../core/shape.ts';
/**
 * Radio voice: the words a call is made with. Every intent has wording pools in three registers — calm, urgent
 * (stress, high importance) and terse (a laconic temperament) — and a speaker's temperament (from his id: steady,
 * terse, chatty, anxious), his stress right now (suppression, morale, wounds) and the call's importance pick the
 * register and the flourishes (a chatty speaker adds a sign-off, an anxious one hesitates). The wording last used
 * for an intent is not picked again until three others have been, so the same event never reads the same way twice
 * in a row. Slots: {g} grid, {dir} compass direction, {dist} distance in words, {who} a soldier / vehicle, {to} the
 * addressee, {me} the caller, {flag}, {what}, {n} a number in words, {conf} confidence in words, {side} a flank.
 */
const P = {
  contact: {
    calm: ['Contact, {dir}, {dist}.', 'Eyes on enemy {dir}, about {dist}.', 'Movement {dir} — enemy infantry, {dist}.', 'Got contact {dir}, {dist} out.', 'Enemy {dir}, roughly {dist}.'],
    urgent: ['Contact {dir}! {dist}!', 'Enemy {dir}, close — {dist}!', "They're {dir} of us — {dist}!", 'Contact contact, {dir}!', 'Shooters {dir}! Get down!'],
    terse: ['Contact {dir}.', 'Enemy {dir}, {dist}.', 'Tangos {dir}.'],
  },
  heard: {
    calm: ['Shots {dir}, no visual.', 'Hearing fire {dir} — can\'t see the shooter.', 'Something {dir}… could be them.', 'Gunfire {dir}, maybe {dist}. Can\'t confirm.'],
    urgent: ['Fire from {dir} — where is he?!', 'Someone\'s shooting from {dir}, I can\'t see him!', 'Rounds coming from {dir}!'],
    terse: ['Shots {dir}. No eyes.', 'Fire {dir}, unconfirmed.'],
  },
  man_down: {
    calm: ['{who} is down.', 'We lost {who}.', '{who}\'s hit. Medic up.'],
    urgent: ['Man down! {who} is hit!', '{who} is down! Medic!', '{who}\'s hit — get to him!', 'They got {who}!'],
    terse: ['{who} down.', 'Lost {who}.'],
  },
  kill: {
    calm: ['Got him.', 'Tango down {dir}.', 'One less.', 'Target down.', 'Enemy down {dir}.'],
    urgent: ['Got him! Keep firing!', 'He\'s down — more {dir}!'],
    terse: ['Down.', 'Got one.', 'Tango down.'],
  },
  pinned: {
    calm: ['{me} taking heavy fire at {g}, requesting support.', 'We\'re pinned at {g}. Anyone close, we could use help.', 'Suppressed at {g} — need someone on their flank.'],
    urgent: ['We\'re pinned at {g}, need support!', 'Heavy fire at {g}! Anyone close, we need help now!', '{me}, pinned down at {g} — requesting backup!', 'Can\'t move at {g}! Need fire on them!'],
    terse: ['Pinned, {g}. Need support.', '{me} pinned at {g}.'],
  },
  panic: {
    calm: ['I— I need to fall back.', 'I\'m pulling back. I can\'t stay here.'],
    urgent: ['I can\'t— I\'m getting out of here!', 'Too much! Pulling back!', 'Not again— I need cover!', 'I\'m out, I\'m out!'],
    terse: ['Falling back!', 'Can\'t hold!'],
  },
  rally: {
    calm: ['Easy, {who} — stay with us.', '{who}, breathe. Find cover and stay put.', 'Stay with me, {who}.'],
    urgent: ['Hold it together, {who}!', '{who}, get back here!', '{who}! Stay down, don\'t run!'],
    terse: ['{who}, hold.', 'Stay put, {who}.'],
  },
  moving: {
    calm: ['Moving up — cover me.', 'On me, let\'s go.', 'Pushing to {flag}.', 'Moving to {flag}, stay spread out.', 'Next bound — move.'],
    urgent: ['Move, move!', 'Go now — cover!', 'Up and over, go!'],
    terse: ['Moving.', 'On me.', 'Bounding.'],
  },
  hold: {
    calm: ['Hold here. Watch your sectors.', 'Dig in, we hold this.', 'Holding at {flag}.'],
    urgent: ['Hold! Nobody moves!', 'Get down and hold!'],
    terse: ['Holding.', 'Hold.'],
  },
  regroup: {
    calm: ['Regroup on me.', 'Fall back to the rally point.', 'Pull back and reorganise.'],
    urgent: ['Fall back, fall back!', 'Back to me, now!'],
    terse: ['Regroup.', 'On me.'],
  },
  predict: {
    calm: ['They\'re going to try our {side}.', 'Watch the {side}, they\'ll flank.', 'Expect them on our {side}.', 'I think they\'re working round our {side}.'],
    urgent: ['They\'re flanking {side}!', 'Watch {side} — they\'re coming round!'],
    terse: ['Watch {side}.', '{side} flank, heads up.'],
  },
  danger_close: {
    calm: ['Danger close at {g} — check fire.', 'Friendlies at {g}, check your fire.'],
    urgent: ['Danger close at {g} — check fire, check fire!', 'Cease fire on {g}, friendlies there!', 'You\'re hitting us at {g}!'],
    terse: ['Check fire, {g}.', 'Friendlies at {g}.', 'Danger close, {g}.'],
  },
  // ---------------------------------------------------------------- vehicles
  veh_contact: {
    calm: ['Armour {dir}, {dist}.', 'Enemy tank {dir}, {dist}.', 'Tracks {dir} — armour, about {dist}.', 'Vehicle {dir}, looks like armour.'],
    urgent: ['Tank {dir}! {dist}!', 'Armour {dir}, close!', 'Enemy armour {dir} — engage!'],
    terse: ['Armour {dir}.', 'Tank, {dir}.'],
  },
  veh_hit: {
    calm: ['{me} took a hit, still moving.', '{me} damaged — continuing.', 'Hit on {me}. We\'re okay.'],
    urgent: ['We\'re hit!', '{me} taking hits!', 'Hit! Hit! Pulling back!', 'That one hurt — {me} damaged!'],
    terse: ['Hit.', '{me} damaged.'],
  },
  veh_lost: {
    calm: ['We lost {who} at {g}.', '{who} is gone.', '{who} knocked out near {g}.'],
    urgent: ['{who} brewed up at {g}!', '{who} is burning!', 'Lost {who}! {g}!'],
    terse: ['{who} lost.', '{who} down, {g}.'],
  },
  veh_kill: {
    calm: ['Target destroyed.', 'Enemy {what} burning at {g}.', 'Got the {what}.', '{what} knocked out.'],
    urgent: ['Got it! {what} burning!', '{what} down — next target!'],
    terse: ['Kill.', '{what} down.'],
  },
  mine_hit: {
    calm: ['{who} hit a mine at {g}.', 'Mine strike, {g}.'],
    urgent: ['Mine! {who} hit a mine at {g}!', 'Mined road at {g}! {who} is hit!', '{who} on a mine, {g}!'],
    terse: ['Mine, {g}.', 'Mine strike, {g}.', '{who} mined.'],
  },
  rolling: {
    calm: ['{me} rolling to {flag} with {to} aboard.', 'En route to {flag}, {to} aboard.', 'Moving {to} up to {flag}.', '{to} mounted, heading for {flag}.'],
    urgent: ['Rolling to {flag}, hold on back there!'],
    terse: ['Rolling to {flag}.', 'En route, {flag}.'],
  },
  // ---------------------------------------------------------------- shared / HQ
  flag_taken: {
    calm: ['{flag} is ours.', 'We hold {flag} now — dig in.', '{flag} secured. Good work, everyone.', 'Flag at {flag} is ours. Consolidate.'],
    urgent: ['{flag} taken! Hold it!', 'We have {flag}! Dig in!', '{flag} is ours — get set, they\'ll hit back!'],
    terse: ['{flag} ours.', '{flag} secured.', 'Got {flag}.'],
  },
  flag_lost: {
    calm: ['We\'ve lost {flag}.', '{flag} has fallen.', 'Enemy holds {flag} now. Fall back to the next line.'],
    urgent: ['{flag} is gone! Fall back!', 'We lost {flag} — regroup!', '{flag} fell — pull back to the next line!'],
    terse: ['{flag} lost.', 'Lost {flag}.', '{flag} is theirs.'],
  },
  flag_contested: {
    calm: ['{flag} is under attack.', 'Enemy on {flag}. Nearby units, respond.', 'They\'re hitting {flag}.'],
    urgent: ['{flag} under attack! All nearby units, respond!', 'Enemy on {flag} — reinforce now!', 'They\'re on {flag}! Anyone close, get there!'],
    terse: ['{flag} contested.', 'Enemy at {flag}.', '{flag} under attack.'],
  },
  recon: {
    calm: ['Recon: {what} at {g}, {conf}.', 'Eyes report {what} near {g} — {conf}.', 'I count {what} at {g}, {conf}.', 'Observation: {what} around {g}, {conf}.'],
    urgent: ['{what} at {g}! {conf}!', 'Heads up — {what} near {g}, {conf}.', 'Got {what} at {g} — {conf}!'],
    terse: ['{what}, {g}, {conf}.', 'Eyes on {what}, {g}. {conf}.', '{g}: {what}, {conf}.'],
  },
  danger_spot: {
    calm: ['All units, avoid {g} — we keep losing people there.', '{g} is a kill zone. Stay clear.', 'Heads up, {g} is hot. Find another way.', 'Route around {g}, it\'s covered.'],
    urgent: ['Stay out of {g}!', '{g} is a kill zone — go around!', 'Nobody goes through {g}!'],
    terse: ['Avoid {g}.', '{g} is hot.', 'Kill zone, {g}.'],
  },
  predict_hq: {
    calm: ['Expect a counter-attack on {flag}.', 'They\'re massing near {flag} — get ready.', 'Looks like they\'re coming for {flag}.', '{flag}, stand by. Enemy building up.'],
    urgent: ['{flag}, they\'re coming — get ready!', 'Counter-attack on {flag} imminent!', '{flag}, brace — here they come!'],
    terse: ['{flag}: expect attack.', 'Enemy massing, {flag}.', '{flag}, stand by.'],
  },
  major_kill: {
    calm: ['Enemy {what} destroyed at {g}.', 'Scratch one {what}.', '{what} down near {g}.', 'Confirmed kill: {what} at {g}.'],
    urgent: ['{what} down at {g}!', 'Got their {what}!', '{what} destroyed — good shooting!'],
    terse: ['{what} destroyed.', '{what} down.', 'Scratch one {what}.'],
  },
  backup: {
    calm: ['{flag} garrison requests reinforcements.', '{flag} needs help — anyone free, move there.', '{me} at {flag}, we need more rifles.'],
    urgent: ['{flag} needs reinforcements now!', 'We can\'t hold {flag} alone!', '{flag} — send everyone you\'ve got!'],
    terse: ['Reinforce {flag}.', '{flag} needs help.', 'More rifles to {flag}.'],
  },
  cas_req: {
    calm: ['Request air strike, {g}. Over.', 'Need air on {g}. Over.', '{me} requesting close air support at {g}.', 'Can we get a gunship on {g}?'],
    urgent: ['Need air on {g} now!', 'Air strike on {g}, danger close for them, not us!', 'Get something on {g}, they\'re dug in!'],
    terse: ['Air, {g}.', 'CAS, {g}.'],
  },
  fire_mission: {
    calm: ['Fire mission, {g}. Over.', 'Requesting artillery on {g}.', 'Need rounds on {g}. Over.'],
    urgent: ['Fire mission {g}, now!', 'Drop everything on {g}!', 'Rounds on {g}, fast!'],
    terse: ['Fire mission, {g}.', 'Arty on {g}.', 'Rounds, {g}.'],
  },
  resupply_req: {
    calm: ['Need resupply at {g}. Over.', 'Running low at {g}, request ammo.', '{me} needs a supply run, {g}.'],
    urgent: ['We\'re almost dry at {g}! Ammo!', 'Out of ammo at {g} — resupply now!', 'Need ammunition at {g}, now!'],
    terse: ['Ammo, {g}.', 'Resupply, {g}.', 'Low on ammo, {g}.'],
  },
  stock_low: {
    calm: ['Stocks low at {g}, request a supply run.', '{g} is running out of everything.', 'Depot at {g} needs a truck.'],
    urgent: ['{g} is nearly empty — send a truck!', 'Nothing left at {g}!'],
    terse: ['Resupply {g}.', '{g} low.', 'Truck to {g}.'],
  },
  pickup_req: {
    calm: ['Request pickup at {g}. Over.', 'Need a ride out of {g}.', '{me} requesting extraction, {g}.'],
    urgent: ['Get us out of {g}!', 'Extraction at {g}, now!', 'Pull us out of {g}!'],
    terse: ['Pickup, {g}.', 'Extract, {g}.', 'Need a ride, {g}.'],
  },
  air_threat: {
    calm: ['Enemy aircraft over {g} — heads up.', 'Air over {g}, theirs.', 'Watch the sky, enemy air at {g}.'],
    urgent: ['Aircraft over {g}! Take cover!', 'Enemy air at {g}!', 'Jets over {g} — get down!'],
    terse: ['Enemy air, {g}.', 'Air threat, {g}.', 'Bandit over {g}.'],
  },
  hq_order: {
    calm: ['All units: {what} {flag}. Out.', 'New tasking — {what} {flag}.', '{flag} is the objective. {what} it.', 'Priority now: {what} {flag}.'],
    urgent: ['All units, {what} {flag} — now!', 'Drop everything: {what} {flag}!'],
    terse: ['{what} {flag}.', 'Objective {flag}: {what}.'],
  },
  hq_won: {
    calm: ['{flag} is ours. Good work.', 'Well done at {flag}. Hold what you have.', '{flag} secured — consolidate.', 'Good job, {flag} is done.'],
    urgent: ['{flag} taken! Dig in, they\'ll be back!'],
    terse: ['{flag} done.'],
  },
  hq_effect: {
    calm: ['Good effect on {flag}.', 'Fires on {flag} are working.', '{flag}: they\'re hurting. Keep it up.'],
    urgent: ['Good hits on {flag}!'],
    terse: ['{flag}: good effect.'],
  },
  hq_held: {
    calm: ['{flag} held. Good work.', 'They broke off at {flag}. Well held.', '{flag} is safe for now.'],
    urgent: ['{flag} held!'],
    terse: ['{flag} held.'],
  },
  hq_failed: {
    calm: ['Pull back from {flag} and regroup.', '{flag} isn\'t working. Fall back and reorganise.', 'Break off from {flag}, regroup on me.'],
    urgent: ['Abort {flag}! Fall back!', 'Get out of {flag}, now!'],
    terse: ['Abort {flag}.', 'Fall back from {flag}.'],
  },
  hq_cancel: {
    calm: ['Cancel the push on {flag}, stand by.', '{flag} is off. Stand by for new tasking.', 'Hold off on {flag}.'],
    urgent: ['Stop the push on {flag}!'],
    terse: ['{flag} cancelled.'],
  },
  task: {
    calm: ['{to}, {what} {flag}. Over.', '{to}, you\'re on {flag} — {what} it.', '{to}: {what} {flag}, move when ready.'],
    urgent: ['{to}, {what} {flag}, now!'],
    terse: ['{to}: {what} {flag}.'],
  },
  wilco: {
    calm: ['{to}, wilco. Out.', 'Copy, moving. Out.', 'Understood, on our way.', 'Wilco — {flag} it is.'],
    urgent: ['Moving now!', 'On it!'],
    terse: ['Wilco.', 'Copy.'],
  },
  ack: {
    calm: ['{to}, {what}.', 'Copy, {to} — {what}.', 'Roger {to}, {what}.', 'Copy that, {to}, {what}.'],
    urgent: ['{to}, on it — {what}!', 'Copy {to}, {what}!'],
    terse: ['Copy, {what}.', 'Roger, {what}.'],
  },
  done: {
    calm: ['Complete. Out.', 'Done on our end. Out.', 'That\'s done. Out.'],
    urgent: ['Done — moving on!'],
    terse: ['Complete.', 'Done.'],
  },
};
/** Intents a chatty speaker signs off (requests and reports, not casualties or orders). */
const CHATTY = new Set(['contact', 'cas_req', 'fire_mission', 'resupply_req', 'pickup_req', 'recon', 'pinned', 'veh_contact', 'air_threat', 'stock_low']);
const ADD_CHATTY = [' Over.', ' How copy?', ' Stay sharp.', ''];
const HESITATE = ['Uh— ', 'Er, ', '', ''];

const NUM = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
export function numWord(n) { n = Math.round(n); return n >= 0 && n < NUM.length ? NUM[n] : String(n); }
export function distWords(m) {
  if (m < 35) return 'close';
  if (m > 1050) return 'over a klick';
  const r = Math.round(m / 50) * 50, h = Math.floor(r / 100), f = r % 100;
  if (h === 0) return 'fifty metres';
  return `${h === 1 ? 'a hundred' : `${numWord(h)} hundred`}${f ? ' and fifty' : ''} metres`;
}
const DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
/** Compass direction from (ax, az) to (bx, bz) (+z is north on the map). */
export function dirWord(ax, az, bx, bz) { const a = Math.atan2(bx - ax, bz - az); return DIRS[((Math.round(a / (Math.PI / 4)) % 8) + 8) % 8]; }
export function confWord(c) { return c >= 0.8 ? 'confirmed' : c >= 0.6 ? 'fairly sure' : c >= 0.4 ? 'probable' : 'unconfirmed'; }

export class Voice {
  constructor() { this.recent = new Map(); this.seed = 0x2545f491;
    settle(this, ['seed']);
  }

  rnd() { this.seed = (Math.imul(this.seed, 1664525) + 1013904223) >>> 0; return this.seed / 4294967296; }

  /** Temperament of a speaker id: 0 steady, 1 terse, 2 chatty, 3 anxious. */
  temper(id) { if (id < 0) return 0; const h = Math.imul(id + 17, 2654435761) >>> 0; return (h >>> 7) % 4; }

  /**
   * Words for `intent`. @param slots fill-ins @param id speaker id (-1: HQ / tower) @param stress 0..1 @param imp 0..1
   */
  say(intent, slots, id = -1, stress = 0, imp = 0.4, team = 0) {
    const pool = P[intent];
    if (!pool) return null;
    const t = this.temper(id);
    const reg = imp >= 0.9 || stress > 0.6 ? 'urgent' : t === 1 || (t === 0 && imp < 0.3 && this.rnd() < 0.4) ? 'terse' : 'calm';
    const list = pool[reg] || pool.calm;
    const k = `${team}:${intent}:${reg}`, used = this.recent.get(k) || [];
    let i = Math.floor(this.rnd() * list.length);
    for (let tries = 0; tries < list.length && used.indexOf(i) >= 0; tries++) i = (i + 1) % list.length;
    used.push(i); if (used.length > Math.min(3, list.length - 1)) used.shift();
    this.recent.set(k, used);
    let s = list[i].replace(/\{(\w+)\}/g, (_, n) => (slots[n] !== undefined && slots[n] !== '' ? String(slots[n]) : '…'));
    if (t === 3 && stress > 0.3 && reg !== 'terse') { const h = HESITATE[Math.floor(this.rnd() * HESITATE.length)]; if (h) s = h + (/^[A-Z][a-z]/.test(s) && !/^(I|I'm|I'll)\b/.test(s) ? s.charAt(0).toLowerCase() + s.slice(1) : s); }
    if (t === 2 && reg === 'calm' && CHATTY.has(intent) && !/Over\.|Out\.$/.test(s)) s += ADD_CHATTY[Math.floor(this.rnd() * ADD_CHATTY.length)];
    s = s.replace(/([.!?] )([a-z])/g, (_, a, b) => a + b.toUpperCase());
    return s.charAt(0).toUpperCase() + s.slice(1);
  }
}
