import { describe, expect, it } from 'vitest';
import { insideQuad, type Vec2 } from '@vitral/shared/geometry';
import { TAP_LEAD_MS, TAP_WINDOWS, type SceneTap } from '@vitral/shared/protocol';
import { BOLT_LIFE, BOLT_POINTS, boltGlow, boltReach, boltShape, branchGlow, buildStorm, LEADER, MAX_BOLTS, MAX_SHEETS, neighborPairs, SHEET_LIFE, sheetGlow, TAP_SLOT, TAPS_PER_SLOT, type Sheet } from './storm';

function screenAt(x: number, y: number): Vec2[] {
  return [
    { x, y },
    { x: x + 0.2, y },
    { x: x + 0.2, y: y + 0.12 },
    { x, y: y + 0.12 },
  ];
}

const row = [screenAt(0, 0.3), screenAt(0.3, 0.32), screenAt(0.6, 0.29), screenAt(0.9, 0.3), screenAt(1.2, 0.31)];
const ownerOfEachScreen = row.map((_, i) => i);
const distance = (a: Vec2, b: Vec2) => Math.hypot(a.x - b.x, a.y - b.y);

describe('tormenta', () => {
  it('une cada pantalla con sus vecinas sin repetir pares', () => {
    const pairs = neighborPairs(row);
    const keys = pairs.map(([a, b]) => `${a}-${b}`);

    expect(new Set(keys).size).toBe(keys.length);
    row.forEach((_, i) => expect(pairs.some((pair) => pair.includes(i))).toBe(true));
    expect(keys).toContain('0-1');
    expect(keys).not.toContain('0-4');
  });

  it('todas las pantallas ven los mismos rayos aunque la sala ya haya descartado los toques viejos', () => {
    const storm = buildStorm({ screens: row, seed: 5, owners: ownerOfEachScreen });
    const window = TAP_WINDOWS.get('lightning')!;
    const taps: SceneTap[] = Array.from({ length: 60 }, (_, k) => ({ device: k % 5, at: 3590 + k * 0.37 }));
    for (let t = 3595; t < 3612; t += 0.1) {
      const keptByRoom = taps.filter((tap) => tap.at > t + TAP_LEAD_MS / 1000 - window && tap.at <= t + TAP_LEAD_MS / 1000);
      const seenSoFar = taps.filter((tap) => tap.at <= t + TAP_LEAD_MS / 1000);

      expect(storm.boltsAt(t, keptByRoom)).toEqual(storm.boltsAt(t, seenSoFar));
      expect(storm.boltsBetween(t - 0.35 - 0.1, t - 0.35, keptByRoom)).toEqual(storm.boltsBetween(t - 0.35 - 0.1, t - 0.35, seenSoFar));
    }
  });

  it('nunca hay más rayos a la vez que los previstos, aunque todas las pantallas toquen sin parar', () => {
    const many = Array.from({ length: 16 }, (_, i) => screenAt((i % 4) * 0.3, Math.floor(i / 4) * 0.3));
    const storm = buildStorm({ screens: many, seed: 8, owners: many.map((_, i) => i) });
    const taps: SceneTap[] = many.flatMap((_, device) => Array.from({ length: 30 }, (_, k) => ({ device, at: TAP_SLOT * (k + 1) - 0.01 * (device + 1) - (k % 2) * (TAP_SLOT - 0.2) })));
    const largest = Math.max(...Array.from({ length: 400 }, (_, k) => storm.boltsAt(k * 0.09, taps).length));

    expect(largest).toBeLessThanOrEqual(MAX_BOLTS);
    expect(largest).toBeGreaterThan(TAPS_PER_SLOT);
  });

  it('cada rayo cae de arriba abajo de una pantalla o salta de una a una vecina, y hay de los dos', () => {
    const storm = buildStorm({ screens: row, seed: 9, owners: [] });
    const neighbors = new Set(storm.pairs.map(([a, b]) => `${Math.min(a, b)}-${Math.max(a, b)}`));
    const bolts = storm.boltsBetween(0, 400, []);
    const strikes = bolts.filter((bolt) => bolt.screens[0] === bolt.screens[1]);
    const jumps = bolts.filter((bolt) => bolt.screens[0] !== bolt.screens[1]);
    const heightOfScreen = 0.12;

    expect(bolts.length).toBeGreaterThan(50);
    expect(strikes.length).toBeGreaterThan(bolts.length / 4);
    expect(jumps.length).toBeGreaterThan(bolts.length / 4);
    strikes.forEach((bolt) => expect(bolt.to.y - bolt.from.y).toBeGreaterThan(0.7 * heightOfScreen));
    jumps.forEach((bolt) => expect(neighbors.has(`${Math.min(...bolt.screens)}-${Math.max(...bolt.screens)}`)).toBe(true));
    bolts.forEach((bolt) => expect(insideQuad(row[bolt.screens[0]]!, bolt.from) && insideQuad(row[bolt.screens[1]]!, bolt.to)).toBe(true));
  });

  it('con una sola pantalla el rayo la cruza', () => {
    const alone = [screenAt(0, 0)];
    const storm = buildStorm({ screens: alone, seed: 1, owners: [0] });
    const bolts = Array.from({ length: 100 }, (_, k) => storm.boltsAt(k * 0.3, [{ device: 0, at: 4 }])).flat();

    expect(bolts.length).toBeGreaterThan(0);
    bolts.forEach((bolt) => expect(insideQuad(alone[0]!, bolt.from) && insideQuad(alone[0]!, bolt.to)).toBe(true));
  });

  it('un toque lanza un rayo de su pantalla hacia una vecina, que se ve mientras dura', () => {
    const storm = buildStorm({ screens: row, seed: 4, owners: [10, 11, 12, 13, 14] });
    const tap = { device: 12, at: 20.4 };
    const tapped = (t: number) => storm.boltsAt(t, [tap]).filter((bolt) => bolt.device === 12);

    expect(tapped(20.39)).toHaveLength(0);
    expect(tapped(20.4)).toHaveLength(1);
    expect(tapped(20.4 + BOLT_LIFE - 0.01)).toHaveLength(1);
    expect(tapped(20.4 + BOLT_LIFE)).toHaveLength(0);
    expect(tapped(20.5)[0]!.screens[0]).toBe(2);
    expect(storm.boltsAt(20.5, [{ device: 99, at: 20.4 }]).some((bolt) => bolt.device !== null)).toBe(false);
  });

  it('el rayo de un toque sale del punto tocado y sigue igual en todo lo demás', () => {
    const storm = buildStorm({ screens: row, seed: 4, owners: [10, 11, 12, 13, 14] });
    const touchedPoint = { x: 0.61, y: 0.4 };
    const boltOf = (tap: SceneTap) => storm.boltsAt(20.5, [tap]).find((bolt) => bolt.device === 12)!;
    const withoutPoint = boltOf({ device: 12, at: 20.4 });
    const withPoint = boltOf({ device: 12, at: 20.4, gesture: { from: touchedPoint, to: touchedPoint, hold: 0 } });

    expect(withPoint.from).toEqual(touchedPoint);
    expect(withoutPoint.from).not.toEqual(touchedPoint);
    expect({ ...withPoint, from: withoutPoint.from }).toEqual(withoutPoint);
  });

  it('el punto tocado vale aunque la pantalla haya girado, pero no si cae fuera de ella', () => {
    const storm = buildStorm({ screens: row, seed: 4, owners: [10, 11, 12, 13, 14] });
    const middle = { x: 0.7, y: 0.35 };
    const turned = (p: Vec2, angle: number) => ({
      x: middle.x + (p.x - middle.x) * Math.cos(angle) - (p.y - middle.y) * Math.sin(angle),
      y: middle.y + (p.x - middle.x) * Math.sin(angle) + (p.y - middle.y) * Math.cos(angle),
    });
    const cornerOfTurnedScreen = turned({ x: 0.795, y: 0.405 }, 0.5);
    const justPastTheEdge = { x: 0.595, y: 0.35 };
    const justPastTheTurningCircle = { x: 0.58, y: 0.35 };
    const pastTheTurningCircle = { x: 0.575, y: 0.35 };
    const onNeighborScreen = { x: 0.95, y: 0.35 };
    const boltOf = (from?: Vec2) => storm.boltsAt(20.5, [{ device: 12, at: 20.4, ...(from && { gesture: { from, to: from, hold: 0 } }) }]).find((bolt) => bolt.device === 12)!;

    expect(boltOf(cornerOfTurnedScreen).from).toEqual(cornerOfTurnedScreen);
    expect(boltOf(justPastTheEdge).from).toEqual(justPastTheEdge);
    expect(boltOf(justPastTheTurningCircle).from).toEqual(justPastTheTurningCircle);
    expect(boltOf(pastTheTurningCircle)).toEqual(boltOf());
    expect(boltOf(onNeighborScreen)).toEqual(boltOf());
  });

  it('con una sola pantalla el rayo de un toque sale del punto tocado y la cruza', () => {
    const alone = [screenAt(0, 0)];
    const storm = buildStorm({ screens: alone, seed: 1, owners: [0] });
    const touchedPoint = { x: 0.05, y: 0.1 };
    const bolt = storm.boltsAt(4.1, [{ device: 0, at: 4, gesture: { from: touchedPoint, to: touchedPoint, hold: 0 } }]).find((each) => each.device === 0)!;

    expect(bolt.from).toEqual(touchedPoint);
    expect(insideQuad(alone[0]!, bolt.to)).toBe(true);
  });

  it('en cada tramo cada pantalla lanza un rayo como mucho, entre todas no más que el tope, y la sala espera un segundo entre toques', () => {
    const many = Array.from({ length: 12 }, (_, i) => screenAt((i % 6) * 0.3, Math.floor(i / 6) * 0.3));
    const storm = buildStorm({ screens: many, seed: 2, owners: many.map((_, i) => i) });
    const slotStart = 10 * TAP_SLOT;
    const twiceBySameScreen = [{ device: 3, at: slotStart + 0.1 }, { device: 3, at: slotStart + 0.3 }];
    const allScreens = many.map((_, device) => ({ device, at: slotStart + 0.01 * device }));
    const endOfSlot = { device: 3, at: slotStart + TAP_SLOT - 0.2 };
    const tappedAt = (taps: SceneTap[]) => storm.boltsAt(slotStart + 0.35, taps).filter((bolt) => bolt.device !== null);

    expect(tappedAt(twiceBySameScreen)).toHaveLength(1);
    expect(storm.boltsBetween(slotStart + 0.2, slotStart + 0.5, twiceBySameScreen).filter((bolt) => bolt.device !== null)).toHaveLength(0);
    expect(tappedAt(allScreens).map((bolt) => bolt.device)).toEqual(allScreens.slice(0, TAPS_PER_SLOT).map((tap) => tap.device));
    expect(storm.canLaunch(3, slotStart + 0.5, [twiceBySameScreen[0]!])).toBe(false);
    expect(storm.canLaunch(3, slotStart + TAP_SLOT + 0.01, [twiceBySameScreen[0]!])).toBe(true);
    expect(storm.canLaunch(3, slotStart + TAP_SLOT + 0.25, [endOfSlot])).toBe(false);
    expect(storm.canLaunch(3, slotStart + TAP_SLOT + 1.25, [endOfSlot])).toBe(true);
  });

  it('cada rayo cae una sola vez al recorrer el tiempo de a pedazos', () => {
    const storm = buildStorm({ screens: row, seed: 6, owners: ownerOfEachScreen });
    const taps: SceneTap[] = [{ device: 1, at: 5.05 }, { device: 3, at: 7.77 }];
    const inPieces = Array.from({ length: 80 }, (_, k) => storm.boltsBetween(k * 0.125, (k + 1) * 0.125, taps)).flat();
    const atOnce = storm.boltsBetween(0, 10, taps);
    const byStart = (bolts: typeof atOnce) => [...bolts].sort((a, b) => a.start - b.start);

    expect(byStart(inPieces)).toEqual(byStart(atOnce));
    expect(atOnce.filter((bolt) => bolt.device !== null)).toHaveLength(2);
  });

  it('la sala guarda cada toque mientras su rayo se ve, truena o decide si sale otro del mismo tramo', () => {
    expect(BOLT_LIFE + TAP_SLOT + TAP_LEAD_MS / 1000 + 0.35).toBeLessThan(TAP_WINDOWS.get('lightning')!);
  });

  it('el rayo une sus dos puntas en zigzag, con ramas más finas que salen del canal y ramitas que salen de las ramas', () => {
    const storm = buildStorm({ screens: row, seed: 3, owners: [] });
    const bolt = Array.from({ length: 50 }, (_, k) => storm.boltsAt(k * 0.3, [])).flat()[0]!;
    const [main, ...offshoots] = boltShape(bolt);
    const lengthOf = (points: Vec2[]) => points.slice(1).reduce((sum, point, k) => sum + distance(point, points[k]!), 0);
    const branches = offshoots.filter((stroke) => stroke.weight === 0.5);
    const twigs = offshoots.filter((stroke) => stroke.weight < 0.5);

    expect(main!.points[0]).toEqual(bolt.from);
    expect(main!.points.at(-1)).toEqual(bolt.to);
    expect(main!.weight).toBe(1);
    expect(lengthOf(main!.points)).toBeGreaterThan(1.1 * distance(bolt.from, bolt.to));
    expect(branches.length).toBeGreaterThan(2);
    expect(twigs.length).toBeGreaterThan(branches.length);
    branches.forEach((branch) => expect(main!.points).toContainEqual(branch.points[0]));
    twigs.forEach((twig) => expect(branches.some((branch) => branch.points.some((point) => point === twig.points[0]))).toBe(true));
    offshoots.forEach((stroke) => expect(lengthOf(stroke.points)).toBeLessThan(0.6 * lengthOf(main!.points)));
    expect(offshoots.reduce((sum, stroke) => sum + stroke.points.length, main!.points.length)).toBe(BOLT_POINTS);
    expect(boltShape(bolt)).toEqual(boltShape(bolt));
  });

  it('los rayos del programa caen de arriba hacia abajo', () => {
    const storm = buildStorm({ screens: row, seed: 3, owners: [] });
    const bolts = storm.boltsBetween(0, 200, []);

    expect(bolts.length).toBeGreaterThan(20);
    bolts.forEach((bolt) => expect(bolt.from.y).toBeLessThanOrEqual(bolt.to.y));
    bolts.forEach((bolt) => expect(insideQuad(row[bolt.screens[0]]!, bolt.from) && insideQuad(row[bolt.screens[1]]!, bolt.to)).toBe(true));
  });

  it('el rayo baja abriendo camino, destella al llegar, descarga dos veces más y se apaga; las ramas solo acompañan el primer destello', () => {
    const strike = LEADER + 0.001;

    expect(boltReach(0)).toBe(0);
    expect(boltReach(LEADER / 2)).toBeCloseTo(0.5, 9);
    expect(boltReach(LEADER)).toBe(1);
    expect(boltGlow(LEADER / 2)).toBeLessThan(0.5 * boltGlow(strike));
    expect(boltGlow(strike)).toBeGreaterThan(0.95);
    expect(boltGlow(LEADER + 0.12)).toBeLessThan(0.3);
    expect(boltGlow(LEADER + 0.145)).toBeGreaterThan(0.7);
    expect(boltGlow(LEADER + 0.25)).toBeLessThan(boltGlow(LEADER + 0.275));
    expect(boltGlow(BOLT_LIFE - 0.02)).toBeLessThan(0.05);
    expect(boltGlow(BOLT_LIFE)).toBe(0);
    expect(boltGlow(-0.01)).toBe(0);
    expect(branchGlow(strike)).toBeGreaterThan(0.7);
    expect(branchGlow(LEADER + 0.145)).toBeLessThan(0.1);
    expect(branchGlow(BOLT_LIFE)).toBe(0);
  });

  it('entre nubes hay relámpagos sin rayo, iguales en todas las pantallas, que titilan y se apagan', () => {
    const storm = buildStorm({ screens: row, seed: 3, owners: [] });
    const sheets = storm.sheetsBetween(0, 300);
    const inPieces = Array.from({ length: 600 }, (_, k) => storm.sheetsBetween(k * 0.5, (k + 1) * 0.5)).flat();
    const mostAtOnce = Math.max(...Array.from({ length: 3000 }, (_, k) => storm.sheetsBetween(k * 0.1 - SHEET_LIFE, k * 0.1).length));
    const brightest = (sheet: Sheet) => Math.max(...Array.from({ length: 50 }, (_, k) => sheetGlow(sheet, (k * SHEET_LIFE) / 50)));

    expect(sheets.length).toBeGreaterThan(40);
    expect(inPieces).toEqual(sheets);
    expect(buildStorm({ screens: row, seed: 3, owners: [] }).sheetsBetween(0, 300)).toEqual(sheets);
    expect(mostAtOnce).toBeLessThanOrEqual(MAX_SHEETS);
    sheets.forEach((sheet) => expect(row.some((quad) => insideQuad(quad, sheet.at))).toBe(true));
    sheets.forEach((sheet) => expect(brightest(sheet)).toBeGreaterThan(0.3));
    sheets.forEach((sheet) => expect(sheetGlow(sheet, SHEET_LIFE)).toBe(0));
    expect(new Set(sheets.slice(0, 10).map((sheet) => sheetGlow(sheet, 0.2).toFixed(3))).size).toBeGreaterThan(5);
  });
});
