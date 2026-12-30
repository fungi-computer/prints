/* global defineScene */
// "A boy steals a bag and runs through an alley, a guard chases him, the camera follows."
defineScene({
  seconds: 7,
  aspectRatio: "16:9",
  handles: {
    boy: { x: 0, z: -14, facing: 0 },
    guard: { x: 0.5, z: -18.2, facing: 0 },
    corner: { x: 0, z: 6 },
  },
  build({ THREE, kit, handles }) {
    kit.light("day", { reach: 24, haze: 60 });
    kit.ground({ color: "#c3bfb8", lines: 2 });
    // The alley runs along z, then opens to the right at the corner.
    for (let i = 0; i < 6; i += 1) {
      kit.building({
        x: -6.2,
        z: -24 + i * 7,
        width: 7,
        height: 8 + (i % 3) * 2,
        depth: 7,
        color: "#a8a3b2",
      });
      if (i < 4)
        kit.building({
          x: 6.2,
          z: -24 + i * 7,
          width: 7,
          height: 7 + ((i + 1) % 3) * 2,
          depth: 7,
          color: "#b5aca4",
        });
    }
    kit.building({
      x: 4,
      z: 15,
      width: 24,
      height: 9,
      depth: 6,
      color: "#9d9aac",
    });
    kit.box({
      x: -1.9,
      z: -9,
      width: 0.9,
      height: 0.9,
      depth: 0.9,
      color: "#94806c",
    });
    kit.box({
      x: 1.9,
      z: -3.2,
      width: 1,
      height: 1.3,
      depth: 1,
      color: "#94806c",
    });
    kit.box({
      x: 1.8,
      z: -3.1,
      y: 1.3,
      width: 0.7,
      height: 0.6,
      depth: 0.7,
      color: "#a08c78",
    });

    const boy = kit.person({
      name: "Boy",
      place: handles.boy,
      height: 1.5,
      color: "#e08a3c",
      trousers: "#45506e",
    });
    const guard = kit.person({
      name: "Guard",
      place: handles.guard,
      height: 1.88,
      color: "#35549c",
      trousers: "#262c44",
      hair: "none",
      skin: "#c99b77",
    });
    const bag = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.24, 0.3),
      new THREE.MeshLambertMaterial({ color: "#b8323a" }),
    );
    bag.castShadow = true;
    bag.position.y = -0.16;
    boy.hands.right.add(bag);
    const corner = [handles.corner.x, handles.corner.z];
    boy.acts([
      { at: 0, run: [[-0.5, -7], [-0.6, -2], corner, [12, 9.5]], for: 7.2 },
    ]);
    guard.acts([
      {
        at: 0,
        run: [
          [0.4, -8],
          [-0.6, -2],
          [corner[0] - 0.3, corner[1]],
          [9.2, 8.6],
        ],
        for: 7.2,
      },
      { at: 0.4, point: boy, for: 1.5 },
    ]);

    kit.shoot([
      {
        at: 0,
        follow: boy,
        offset: [0.5, 1.15, 4.2],
        look: boy,
        lens: 32,
        shake: 0.5,
      },
      {
        at: 3,
        follow: guard,
        offset: [0.7, 2.3, -3.4],
        look: boy,
        lens: 28,
        shake: 0.6,
      },
      {
        at: 4.8,
        from: [15, 0.9, 7.6],
        look: [6, 1, 8],
        lookTo: [10, 1, 8.8],
        lens: 40,
        shake: 0.4,
      },
    ]);
  },
});
