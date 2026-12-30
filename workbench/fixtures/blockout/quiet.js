/* global defineScene */
// "An old woman sits alone on a bench under a tree at sunset; the camera turns slowly round her."
defineScene({
  seconds: 10,
  aspectRatio: "16:9",
  handles: {
    ada: { x: 0, z: 0, facing: 0 },
    tree: { x: -1.7, z: -1.5 },
  },
  build({ THREE, scene, kit, handles }) {
    kit.light("sunset", { reach: 12, haze: 90 });
    kit.ground({ color: "#93a07c", lines: 0 });
    kit.bench({
      x: handles.ada.x,
      z: handles.ada.z,
      facing: handles.ada.facing,
      width: 1.9,
    });
    kit.tree({
      x: handles.tree.x,
      z: handles.tree.z,
      width: 4.4,
      height: 5.4,
      depth: 4.4,
      color: "#c98a4a",
    });
    kit.railing({ x: 0, z: -7, width: 40, color: "#6d6473" });
    for (let i = 0; i < 9; i += 1)
      kit.tree({
        x: -24 + i * 6,
        z: -19 - (i % 3) * 3,
        width: 5,
        height: 6 + (i % 2) * 2,
        depth: 5,
        color: "#8d7a5c",
      });
    kit.lamp({ x: 3.6, z: -1.8 });

    const ada = kit.person({
      name: "Ada",
      place: handles.ada,
      height: 1.56,
      color: "#7a6a9c",
      wears: "coat",
      hair: "bun",
      hairColor: "#d9d6dc",
    });
    ada.acts([
      { at: 0, sit: 0.45 },
      { at: 0, pose: { headNod: 18, lean: 9 }, for: 5 },
      { at: 5, look: [-1.2, 2.6, 4], for: 5 },
    ]);

    // Leaves fall on paths worked out from t, so any second can be drawn first.
    const leafCut = new THREE.PlaneGeometry(0.13, 0.09);
    const random = kit.randomFrom(7);
    const leaves = Array.from({ length: 26 }, () => {
      const leaf = new THREE.Mesh(
        leafCut,
        new THREE.MeshLambertMaterial({
          color: random() < 0.5 ? "#d9772f" : "#e0a53d",
          side: THREE.DoubleSide,
        }),
      );
      scene.add(leaf);
      return {
        leaf,
        x: random() * 5 - 2.5,
        z: random() * 3.4 - 2.4,
        late: random() * 9,
        turn: random() * 6,
      };
    });

    kit.shoot([
      {
        at: 0,
        orbit: {
          around: ada,
          radius: 4.2,
          radiusTo: 2.7,
          height: 1.5,
          heightTo: 1.25,
          start: 48,
          end: -28,
        },
        lens: 40,
        ease: "linear",
      },
    ]);

    return (t) => {
      for (const { leaf, x, z, late, turn } of leaves) {
        const fall = ((t + late) % 9) / 9;
        leaf.position.set(
          handles.tree.x + x + Math.sin(fall * 9 + turn) * 0.35,
          3.6 * (1 - fall) + 0.02,
          handles.tree.z + z + fall * 0.8,
        );
        leaf.rotation.set(fall * 11 + turn, turn, fall * 7);
      }
    };
  },
});
