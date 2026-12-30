/* global defineScene */
// "Two friends walk along a night market, one stops, the camera swings round her."
defineScene({
  seconds: 9,
  aspectRatio: "16:9",
  handles: {
    mira: { x: -7, z: 0.45, facing: 90 },
    kato: { x: -7.1, z: -0.5, facing: 90 },
    stop: { x: 0, z: 0.45 },
  },
  build({ kit, handles }) {
    kit.light("night", { reach: 14 });
    kit.ground({ color: "#6d7088", lines: 2 });

    // Two rows of stalls make the lane; the lights hang between them.
    const colors = ["#c4574f", "#4f7fc4", "#c49a4f", "#5fa37a", "#a35f9a"];
    for (let i = 0; i < 9; i += 1) {
      const x = -13 + i * 3.2;
      kit.stall({ x, z: -3.6, color: colors[i % 5] });
      if (i !== 4)
        kit.stall({ x, z: 4.2, facing: 180, color: colors[(i + 2) % 5] });
    }
    // Dark houses behind the stalls close the street in.
    for (let i = 0; i < 6; i += 1) {
      kit.building({
        x: -17 + i * 7,
        z: -10,
        width: 6.4,
        height: 7 + (i % 3) * 2.5,
        depth: 6,
        color: "#474d6b",
      });
      kit.building({
        x: -17 + i * 7,
        z: 11,
        width: 6.4,
        height: 6 + ((i + 1) % 3) * 2.5,
        depth: 6,
        color: "#474d6b",
      });
    }
    kit.building({
      x: -26,
      z: 0,
      width: 6,
      height: 11,
      depth: 22,
      color: "#3d4360",
    });
    const lanterns = [];
    for (let i = 0; i < 14; i += 1)
      lanterns.push(
        kit.lantern({ x: -13 + i * 2, y: 3 + (i % 2) * 0.35, z: -1.6 }),
      );
    for (const i of [2, 6, 10]) kit.glow(lanterns[i], 0);
    kit.crowd({
      count: 9,
      from: [-14, -1.9],
      to: [14, -1.9],
      width: 1,
      standing: 0.4,
      seed: 4,
    });

    const mira = kit.person({
      name: "Mira",
      place: handles.mira,
      color: "#e06bb4",
      hair: "long",
      wears: "skirt",
      height: 1.62,
    });
    const kato = kit.person({
      name: "Kato",
      place: handles.kato,
      color: "#5b87e6",
      height: 1.78,
    });
    mira.acts([
      { at: 0, walk: [handles.stop.x, handles.stop.z], for: 5 },
      { at: 0.5, talk: true, for: 3.2 },
      { at: 0.6, look: kato, for: 3.6 },
      { at: 5.6, turn: 0 },
      { at: 5.8, look: [2, 3.4, 6], for: 3.2 },
    ]);
    kato.acts([
      { at: 0, walk: [handles.stop.x + 1.7, -0.5], for: 6 },
      { at: 0.4, look: mira, for: 4 },
      { at: 6.3, turn: mira },
    ]);

    kit.shoot([
      { at: 0, follow: mira, offset: [0.9, 1.5, 3.4], look: mira, lens: 35 },
      {
        at: 5,
        orbit: { around: mira, radius: 3, height: 1.5, start: 70, end: -35 },
        lens: 40,
        lensTo: 50,
      },
    ]);

    return (t) => {
      lanterns.forEach((lantern, i) => {
        lantern.position.x = -13 + i * 2 + kit.wander(t, i) * 0.05;
      });
    };
  },
});
