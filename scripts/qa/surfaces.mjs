import assert from 'node:assert/strict';
import { join } from 'node:path';
import { collectRejections, identity, integer, observePage, options, readyLab, run } from './common.mjs';

// Photograph the generated landmarks from fixed local angles. A lab profile
// deliberately fixes the sun, camera and clock to compare material changes.
await run('surfaces', options(), async ({ browser, url, out, report, opts }) => {
  const viewport = { width: integer(opts.width, 1280, 'width'), height: integer(opts.height, 800, 'height') };
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await observePage(page, report.issues, report.notes);
  await readyLab(page, url, { q: opts.quality ?? 'high', arch: 'jovian' });
  const scenes = opts.positional.length ? opts.positional : [
    'verdant:7:3:village', 'ocean:7:3:reef', 'desert:7:3:ruin', 'barren:7:3:crater',
    'crystal:7:3:crystal', 'xeno:7:3:flora', 'glacier:7:3:ice', 'lava:7:3:volcano',
    'ecumenopolis:7:3:city', 'eyeball:7:3:peak',
  ];
  const result = report.result = { viewport, renderer: await identity(page), cases: [] };
  const views = (opts.views ?? 'globe,coast,land,dusk').split(',');
  for (const scene of scenes) {
    const [arch, seed = '7', grade = '3', target = 'peak'] = scene.split(':');
    const config = { arch, seed: Number(seed), grade: Number(grade), target };
    const sample = await page.evaluate(async ({ arch, seed, grade, target }) => {
      const lab = window.__lab;
      const spec = await lab.load(arch, seed, grade);
      const view = lab.views()[0];
      const { stage } = lab;
      stage.freeCamera = false;
      stage.camera.near = 0.01;
      stage.camera.far = 3000;
      stage.time = 0;
      stage.renderOnce(0.4);
      let landmark = view.landmarks[target] ?? view.landmarks.peak;
      if (target === 'sea') {
        const { positions, data } = view.planet.terrainInfo.mesh;
        let min = 0;
        for (let i = 1; i < data.length / 4; i++) if (data[i * 4] < data[min * 4]) min = i;
        const p = Array.from(positions.slice(min * 3, min * 3 + 3));
        const len = Math.hypot(...p);
        landmark = { dir: p.map(v => v / len), radius: view.planet.oceanRadius };
      }
      return { world: spec.name, traits: spec.traits, variant: spec.render.variant, landmark,
        available: Object.keys(view.landmarks), extent: view.extent, lowPoly: view.params.lowPoly };
    }, config);
    const row = { ...config, ...sample, images: [] };
    result.cases.push(row);
    assert.ok(sample.landmark, scene + ' has no landmark');
    for (const mode of views) {
      const stats = await page.evaluate(({ mode, landmark }) => {
        const { stage } = window.__lab;
        const view = window.__lab.views()[0];
        const { planet } = view;
        const { camera, renderer } = stage;
        const vec = (...a) => camera.position.clone().set(...a);
        const origin = vec(0, 0, 0);
        const up = planet.spin.localToWorld(vec(...landmark.dir)).normalize();
        const side = vec(0, 1, 0).cross(up);
        if (side.lengthSq() < 0.01) side.set(0, 0, 1).cross(up);
        side.normalize();
        const ahead = up.clone().cross(side).normalize();
        const target = up.clone().multiplyScalar(landmark.radius);
        let key = up.clone().multiplyScalar(0.72).addScaledVector(side, -0.84).addScaledVector(ahead, -0.32);
        view.setFlightCloudFade(0);
        camera.fov = 35;
        camera.up.copy(up);
        if (mode === 'globe' || mode === 'terminator' || mode === 'coast') {
          camera.up.set(0, 1, 0);
          camera.position.set(0.56, 0.32, 1).normalize().multiplyScalar(mode === 'coast' ? 1.85 : 4.38);
          camera.lookAt(origin);
          key = mode === 'terminator' ? vec(-1, 0.23, 0.26) : vec(-0.35, 0.64, 0.8);
        } else if (mode.startsWith('moon')) {
          const moon = planet.moonMeshes[0];
          if (!moon) throw Error('Selected specimen has no moon');
          const center = moon.getWorldPosition(vec(0, 0, 0));
          const radial = center.clone().normalize();
          const rim = radial.clone().cross(vec(0, 1, 0)).normalize();
          const viewDir = rim.clone().addScaledVector(radial, -.28).normalize();
          const light = radial.clone().addScaledVector(rim, .28).normalize();
          camera.up.copy(rim).cross(radial).normalize();
          camera.position.copy(center).addScaledVector(viewDir, 5.24 * moon.getWorldScale(vec(0, 0, 0)).x);
          camera.lookAt(center);
          key = mode === 'moonFull' ? viewDir : mode === 'moonHalf' ? light :
            mode === 'moonEclipse' ? radial.negate() : light.clone().addScaledVector(viewDir, -1.35);
        } else if (['island','falls','cascade','cave','grove','blossom','pagoda','garden','impact','outlet'].includes(mode)) {
          const frame = (east,rise,north) => target.clone().addScaledVector(side,east * landmark.weight)
            .addScaledVector(up,rise * landmark.weight).addScaledVector(ahead,north * landmark.weight);
          const directions = {
            island:[-2.9,1.16,-2.47,.0,-.22,0],
            impact:[-2.02,(planet.oceanRadius-landmark.radius)/landmark.weight+.28,.27,-1.09,(planet.oceanRadius-landmark.radius)/landmark.weight-.03,0],
            outlet:[-2.,.62,.19,-1.15,(planet.oceanRadius-landmark.radius)/landmark.weight+.128,0],
            falls:[-3.7,-.04,.92,-.33,-.41,0],
            cave:[-1.78,-1.12,-1.06,-.23,-.42,0],
            cascade:[-1.85,.21,.36,-.69,-.28,0],
            grove:[-.61,.31,-.75,.18,.21,.159],
            blossom:[.64,.53,-.087,-.14,.33,.33],
            pagoda:[-1.87,.53,1.27,0,.3,.39],
            garden:[-.78,2.22,-1.31,0,0,0],
          };
          const [x,y,z,u,v,w] = directions[mode];
          camera.position.copy(frame(x,y,z));
          camera.lookAt(frame(u,v,w));
          camera.fov = mode === 'island' ? 37 : 53;
          key = up.clone().multiplyScalar(.62).addScaledVector(side,-.83).addScaledVector(ahead,.26);
          if (mode==='pagoda' || mode==='cave') key = up.clone().multiplyScalar(-.39).addScaledVector(side,.3).addScaledVector(ahead,.6);
          view.setFlightCloudFade(.26);
        } else if (mode === 'summit' || mode === 'plume') {
          const scale = Math.max(0.08, Math.min(0.29, landmark.weight ?? 0.18));
          camera.position.copy(target).addScaledVector(up, (mode === 'summit' ? 1.24 : 1.52) * scale)
            .addScaledVector(ahead, (mode === 'summit' ? -2.28 : -1.25) * scale);
          camera.fov = 48;
          camera.lookAt(target.clone().addScaledVector(up, scale * 0.69));
          if (mode === 'plume') key = up.clone().multiplyScalar(-0.06).addScaledVector(ahead, 1).addScaledVector(side, -0.61);
          view.setFlightCloudFade(0.27);
        } else {
          if (mode === 'dusk') key = up.clone().multiplyScalar(0.065).addScaledVector(ahead, 1).addScaledVector(side, 0.44);
          if (mode === 'glint') key = up.clone().multiplyScalar(0.43).addScaledVector(ahead, 1);
          if (mode === 'night') key = up.clone().multiplyScalar(-0.48).addScaledVector(ahead, 1);
          const height = mode === 'overhead' ? 0.63 : mode === 'low' ? 0.056 : mode === 'glint' ? 0.102 : 0.14;
          camera.position.copy(target).addScaledVector(up, height).addScaledVector(ahead, -0.26);
          camera.fov = mode === 'overhead' ? 44 : 56;
          camera.lookAt(target.clone().addScaledVector(up, 0.03));
          view.setFlightCloudFade(0.27);
        }
        stage.setSunDirection(key);
        camera.updateProjectionMatrix();
        stage.renderOnce(0);
        const gl = renderer.getContext();
        let centerLight;
        if (mode.startsWith('moon')) {
          const px = new Uint8Array(32 * 32 * 4);
          gl.readPixels((gl.drawingBufferWidth >> 1) - 16, (gl.drawingBufferHeight >> 1) - 16, 32, 32, gl.RGBA, gl.UNSIGNED_BYTE, px);
          centerLight = px.reduce((sum, v, i) => sum + (i % 4 < 3 ? v : 0), 0) / (32 * 32 * 3);
        }
        if (gl.isContextLost() || gl.getError()) throw Error('WebGL failure');
        return { position: camera.position.toArray(), sun: stage.sunDir.toArray(), fov: camera.fov, centerLight };
      }, { mode, landmark: sample.landmark });
      const file = `${scene.replaceAll(':', '-')}-${mode}.png`;
      row.images.push({ mode, file, ...stats });
      await page.screenshot({ path: join(out, file) });
    }
    const light = Object.fromEntries(row.images.map(({ mode, centerLight }) => [mode, centerLight]));
    if (light.moonFull !== undefined && light.moonEclipse !== undefined) {
      assert.ok(light.moonFull > light.moonEclipse + 50, scene + ' full moon must be brighter than its eclipse');
    }
    console.log(scene, sample.variant, sample.available.join(','));
  }
  await collectRejections(page, report.issues);
});
