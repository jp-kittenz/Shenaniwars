import { SmokeColor } from '../ai/smoke.ts';

/**
 * Diegetic signalling (Milestone 4): no voice lines, no text feed — soldiers show intent with things others can
 * see. This module owns the coloured smoke (white screens, green LZ / MEDEVAC, red CAS / artillery marks) and
 * counts every signal for the reports. Hand signals, weapon postures and vehicle lights are driven from the
 * soldier rig and the vehicle visuals off the same intent state.
 */
const RGB = { white: SmokeColor.WHITE, green: SmokeColor.GREEN, red: SmokeColor.RED };

export class Signals {
  constructor(game) {
    this.game = game;
    this.stats = { white: 0, green: 0, red: 0 };
  }

  /**
   * Thrower pops smoke at (x, z). White screens (7 m, 16 s, blocks sight); green and red are marks (4 m, 30 s,
   * a thin column the aircrews and gunners look for).
   */
  smoke(thrower, x, z, color) {
    const g = this.game, sm = g.ai && g.ai.smoke;
    if (!sm) return;
    const y = g.map.terrain.height(x, z) + 1;
    const c = RGB[color] ?? SmokeColor.WHITE;
    if (c === SmokeColor.WHITE) sm.deploy(x, y, z, 7, 16, g.time, c);
    else sm.deploy(x, y + 1, z, 3.5, 30, g.time, c);
    this.stats[color] = (this.stats[color] || 0) + 1;
    if (thrower) g.bus.emit('signal:smoke', thrower, x, z, color);
    // Coloured marks go out on the air net (SMOKE_MARK) so aircrews look for them.
    if (c !== SmokeColor.WHITE && g.ai && g.ai.airNet) g.ai.airNet.send(g.ai.airNet.T.SMOKE_MARK, thrower ? thrower.team : 0, thrower ? thrower.id : -1, -1, x, z, c === SmokeColor.RED ? 3 : 4, g.time);
  }
}
