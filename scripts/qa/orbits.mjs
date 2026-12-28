import { join } from 'node:path';
import { collectRejections, identity, integer, observePage, options, readyLab, run } from './common.mjs';

// Reproducible camera positions in body space. "storm" and "skim" track the
// main vortex, even when the axis is inclined or the planet spins backwards.
await run('orbits', options(), async ({ browser, url, out, report, opts }) => {
  const viewport = { width: integer(opts.width, 1280, 'width'), height: integer(opts.height, 800, 'height') };
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await observePage(page, report.issues, report.notes);
  await readyLab(page, url, { q: opts.quality ?? 'high', arch: 'jovian' });
  const scenes = opts.positional.length ? opts.positional : ['jovian:3', 'icegiant:4', 'exoticgiant:6', 'hotjupiter:23', 'roguegiant:15'];
  const result = report.result = { viewport, renderer: await identity(page), cases: [] };
  const modes = (opts.views ?? 'wide,disc,storm,skim').split(',');
  for (const scene of scenes) {
    const [arch, seed = '7', grade = '3'] = scene.split(':');
    const traits = await page.evaluate(async ({ arch, seed, grade, t }) => {
      const lab = window.__lab;
      const { stage } = lab;
      stage.time = 0;
      const spec = await lab.load(arch, +seed, +grade);
      stage.freeCamera = false;
      stage.camera.near = 0.005;
      stage.camera.far = 3000;
      window.__labCameraTime = stage.time = t;
      stage.renderOnce(0);
      return spec.traits;
    }, { arch, seed, grade, t: Number(opts.time ?? 3.5) });
    const row = { arch, seed, grade, traits, images: [] };
    result.cases.push(row);
    for (const mode of modes) {
      const stats = await page.evaluate(async ({ mode }) => {
        const { stage } = window.__lab;
        const view = window.__lab.views()[0];
        const { camera, renderer } = stage;
        if (stage.time !== window.__labCameraTime) {
          if (view.planet?.spin) view.planet.spin.rotation.y -= (stage.time-window.__labCameraTime) * view.params.spinSpeed * .35;
          stage.time = window.__labCameraTime;
          stage.renderOnce(0);
        }
        const vec = (...a) => camera.position.clone().set(...a);
        const origin = vec(0, 0, 0);
        const eye = camera.position;
        camera.fov = 35;
        camera.up.set(0, 1, 0);
        let key = vec(-0.51, 0.44, 0.68);
        let aim = origin;
        let tilt = 0;
        if (mode === 'portrait' || mode === 'near' || mode.startsWith('tour')) {
          const { portraitFor } = await import('/src/stage/portrait.ts');
          const { az, el, radius, fill, near } = portraitFor(window.__lab.current()[0], view.extent, stage.elapsed);
          eye.set(Math.sin(az)*Math.cos(el),Math.sin(el),Math.cos(az)*Math.cos(el));
          const fit = stage.fitDistance(radius, fill);
          eye.multiplyScalar(mode === 'near' ? near : fit);
          if (mode.startsWith('tour')) {
            const { ExhibitTour } = await import('/src/stage/ExhibitTour.ts');
            stage.setSunDirection(vec(.62,.3,.72));
            const tour = new ExhibitTour(window.__lab.current()[0], view.extent, stage.elapsed, eye, camera.up, fit, view.tourFocus?.(13));
            const seconds = Number(mode.slice(4));
            tour.sample(seconds, fit, near, eye, camera.up);
            tilt = tour.tilt ?? 0;
            stage.time += seconds;
            // Unlike stars and storms, surface rotation advances by dt.
            if (view.planet?.spin) view.planet.spin.rotation.y += seconds * view.params.spinSpeed * .35;
          }
          key = vec(.62,.3,.72);
        } else if (['ark','gate','interior','river','district','flightdeck','bay','pavilion'].includes(mode)) {
          const { cabin, r } = view;
          const point = (x,y,z) => vec(x*r.radius,y*r.half,z*r.radius).applyMatrix4(cabin.matrixWorld);
          const radial = (x,y,z) => vec(x,y,z).transformDirection(cabin.matrixWorld);
          const down = radial(1,0,0);
          const along = radial(0,1,0);
          camera.fov = 53;
          camera.up.copy(down).negate();
          if (mode === 'ark') {
            eye.copy(along).multiplyScalar(.89).addScaledVector(radial(-.47,0,1),3.07);
            camera.up.copy(radial(-1,0,-.47));
            camera.fov = 37;
          } else if (mode === 'gate') {
            eye.copy(point(.083,1.98,.09));
            aim = point(0,.98,0);
          } else if (mode === 'interior') {
            eye.copy(point(.33,-.72,.17));
            aim = point(.12,.68,-.07);
            camera.fov = 76;
          } else if (mode === 'river') {
            eye.copy(point(.86,-.64,.069));
            aim = point(1,.08,.035);
            camera.fov = 69;
          } else if (mode === 'district') {
            const a = Math.PI*r.aperture/r.sectors*.81;
            const town = (d,y) => point(d*Math.cos(a),y,d*Math.sin(a));
            eye.copy(town(.77,-.68));
            aim = town(.94,-.28);
            camera.up.copy(radial(-Math.cos(a),0,-Math.sin(a)));
            camera.fov = 58;
          } else if (mode === 'flightdeck') {
            eye.copy(point(.26,.65,.086));
            aim = point(.21,.93,0);
            camera.fov = 64;
          } else {
            const a = Math.PI/r.sectors;
            const d = mode === 'bay' ? 1.86 : 2.71;
            eye.copy(point(d*Math.cos(a),-.68,d*Math.sin(a)));
            aim = point(.25*Math.cos(a),-.39,.25*Math.sin(a));
            camera.up.copy(along);
            camera.fov = 59;
          }
          key = radial(.19,.62,.83);
        } else if (['impact','unrest','front','wakefront','cap','closepole'].includes(mode)) {
          const f = view.field, p = f.params;
          if (['impact','unrest','front','wakefront'].includes(mode)) {
            const offset = { impact: .316, unrest: .013, front: .96, wakefront: 1.51 }[mode];
            stage.time = p.period - p.phase + offset;
            stage.renderOnce(0);
            eye.copy(vec(.28,.07,3.53));
          } else {
            const up = f.axis.clone().transformDirection(view.spin.matrixWorld);
            const tangent = vec(0.,0.,1.).transformDirection(view.spin.matrixWorld);
            camera.up.copy(tangent);
            eye.copy(up).multiplyScalar(2.8);
            if (mode === 'closepole') {
              eye.copy(up).multiplyScalar(view.render.radius*1.21).addScaledVector(tangent,.13);
              aim.copy(up).multiplyScalar(view.render.radius).addScaledVector(tangent,-.07);
              camera.fov = 60;
            }
          }
        } else if (['atlas','lane','bridge','sail','spiral','ribbon','between'].includes(mode)) {
          const point = (x,y,z) => vec(x,y,z).applyMatrix4(view.disc.matrixWorld);
          camera.up.copy(point(0,1,0));
          eye.copy(point(.17,1.97,2.72));
          if (mode === 'atlas') {
            eye.copy(point(0,3.69,.12));
          } else if (mode === 'bridge') {
            eye.copy(point(.468,.74,.68));
            aim = point(.624,0,.024);
            camera.fov = 49;
          } else if (mode === 'ribbon') {
            eye.copy(point(-.6,.045,3.23));
          } else if (mode === 'lane') {
            eye.copy(point(.049,.019,.83));
            aim = point(.23,.009,.03);
            camera.fov = 62;
          } else if (mode === 'sail') {
            eye.copy(point(.4,.142,.32));
            aim = point(.57,0,.1);
            camera.fov = 65;
          } else if (mode === 'between') {
            eye.copy(point(-.142,.004,.26));
            aim = point(.74,.02,.1);
            camera.fov = 64;
          }
        } else if (['wind', 'coma', 'behind', 'tail', 'pit', 'train'].includes(mode)) {
          key = vec(.84,.31,.25);
          aim = vec(-.47,-.08,0);
          eye.copy(vec(0,.38,5.35));
          if (mode === 'behind') { eye.copy(key).normalize().multiplyScalar(-3.2); aim = origin; }
          if (mode === 'coma') { eye.copy(vec(.24,.15,1.5)); aim = origin; }
          if (mode === 'tail') {
            eye.copy(vec(-2.73,-.96,-.72));
            aim = vec(-.3,0,0);
            camera.fov = 62;
          }
          if (mode === 'pit') {
            const v = view.tips[view.anchors().findIndex(pin => pin.trait === 'ice_geysers')];
            if (!v) throw Error('The pit camera requires a comet with active vents');
            aim = v.local.clone().applyMatrix4(v.node.matrixWorld);
            const up = aim.clone().normalize();
            eye.copy(aim).addScaledVector(up,.51).addScaledVector(vec(0,1,0),.08);
            key = up.clone().addScaledVector(vec(0,.32,.4),1.);
            camera.fov = 48;
          }
          if (mode === 'train') {
            eye.copy(vec(-1.47,.12,1.87));
            aim = vec(-.94,-.21,-.2);
          }
        } else if (['habitat', 'under', 'skyline', 'docks', 'plan', 'farwall', 'collector', 'console', 'window'].includes(mode)) {
          const { r, spin } = view;
          const point = (x,y,z) => vec(x,y,z).applyMatrix4(spin.matrixWorld);
          const up = vec(0,1,0).transformDirection(spin.matrixWorld);
          const R = r.radius;
          if (r.innerR) {
            const d = .5 * (R + r.innerR);
            const y = r.thickness * .5 + (r.tiers > 1 ? .022 : 0);
            const s = mode === 'under' ? -1 : 1;
            aim = point(-.05, y*s, d);
            eye.copy(point(.18,(y + .92)*s, d+.32));
            if (mode === 'skyline') eye.copy(point(.42,y+.087,d+.04));
            if (mode === 'docks') { eye.copy(point(.25,.17,R+.19)); aim = point(.04,y,R); }
            if (mode === 'plan') { eye.copy(point(.1,3.4*R,1.67*R)); aim = origin; }
            camera.up.copy(up).multiplyScalar(s);
          } else if (r.width) {
            aim = point(0., 0, -R);
            eye.copy(point(.13,.28,-R+1.17));
            if (mode === 'skyline') { eye.copy(point(.8,.022,-R+.26)); camera.up.copy(vec(0,0,1).transformDirection(spin.matrixWorld)); }
            if (mode === 'farwall') { eye.copy(point(.38,.23,R+.047)); camera.up.copy(up); }
            if (mode === 'under') { eye.copy(point(.26,-.12,-R-.61)); camera.up.copy(up); }
            if (mode === 'docks') { eye.copy(point(.21,r.width*.5+.12,-R+.14)); aim = point(.01,r.width*.5,-R); camera.up.copy(up); }
            if (mode === 'plan') { eye.copy(point(.1,R*1.8,R*2.26)); aim = origin; camera.up.copy(up); }
          } else if (view.layout) {
            const i = view.layout.built.findIndex(x => x);
            const local = vec(...view.layout.geo.cells[i]);
            const dir = local.clone().transformDirection(spin.matrixWorld);
            const right = dir.clone().cross(up).normalize();
            aim = dir.clone().multiplyScalar(R);
            eye.copy(aim).addScaledVector(dir, mode === 'window' ? -.46 : mode === 'console' ? .29 : .91)
              .addScaledVector(right,.12).addScaledVector(up,.053);
            camera.up.copy(up);
            key = dir.clone().multiplyScalar(.72).addScaledVector(up,.62).addScaledVector(right,-.42);
          } else {
            eye.copy(point(.18,.36,R*1.62));
            aim = point(0,0,R);
          }
        } else if (['proto', 'young', 'wake', 'sheet'].includes(mode)) {
          const point = (x, y, z) => vec(x, y, z).applyMatrix4(view.body.matrixWorld);
          const gap = view.p.gaps[0];
          const a = gap.phase + view.time * gap.speed;
          const pt = vec(Math.cos(a), 0, Math.sin(a));
          const side = vec(-pt.z, 0, pt.x);
          const pos = pt.clone().multiplyScalar(gap.r);
          const r = gap.planetSize;
          eye.copy(mode === 'proto' ? point(.2,1.72,2.12) : mode === 'sheet' ? point(.1,.056,2.98)
            : pos.clone().addScaledVector(pt, -1.5 * r).addScaledVector(side, (mode === 'wake' ? -16 : 3.9) * r)
              .addScaledVector(vec(0,1,0), (mode === 'wake' ? 11 : 1.22) * r).applyMatrix4(view.body.matrixWorld));
          if (mode === 'young' || mode === 'wake') aim = pos.applyMatrix4(view.body.matrixWorld);
          camera.up.set(0,1,0).transformDirection(view.body.matrixWorld);
        } else if (['event', 'jetbase', 'edge', 'fall', 'away', 'island'].includes(mode)) {
          const point = (x,y,z) => vec(x,y,z).applyMatrix4(view.frame.matrixWorld);
          const r = view.p.discOut;
          eye.copy(point(0.08, 0.23, r*2.93));
          if (mode === 'event') eye.copy(point(-0.75, 1.04, r*3.31));
          if (mode === 'jetbase') {
            eye.copy(point(0.32, 1.54, r*1.1));
            aim = point(-0.52, 1.21, 0);
          }
          if (mode === 'fall') {
            eye.copy(point(-0.15, 0.45, r*0.88));
            aim = point(1.58, 0.05, 1.01);
            camera.fov = 71;
          }
          if (mode === 'island') eye.copy(point(-0.33, 0.51, r*1.79));
          if (mode === 'away') {
            eye.copy(point(-0.15, 0.41, r*0.86));
            aim = point(0.22, 0.34, r*1.74);
            camera.fov = 79;
          }
          camera.up.set(0,1,0).transformDirection(view.frame.matrixWorld);
        } else if (['pair', 'transfer', 'above', 'occult'].includes(mode)) {
          const point = (x,y,z) => vec(x,y,z).applyMatrix4(view.binOrbit.matrixWorld);
          eye.copy(mode === 'pair' ? point(-0.28,0.7,3.9) : mode === 'above' ? point(0.41,4.7,0.65)
            : mode === 'transfer' ? point(-0.21,0.67,1.21) : point(-4.2,0.03,0.18));
          camera.up.set(0,1,0).transformDirection(view.binOrbit.matrixWorld);
          if (mode === 'transfer') aim = point(-0.158,0.,0.18);
        } else if (mode === 'limb' || mode === 'arc' || mode === 'flare' || mode === 'foot') {
          const { spin, render, flareDir } = view;
          const i = render.arcs.findIndex(a => a.kind === 0);
          const arc = render.arcs[Math.max(0,i)];
          const a = arc ? arc.lat * Math.PI / 180 : 0;
          const b = arc ? arc.lon * Math.PI / 180 : 0;
          const up = mode === 'flare' ? flareDir.clone() : vec(Math.cos(a)*Math.cos(b),Math.sin(a),Math.cos(a)*Math.sin(b));
          const north = vec(0,1,0).addScaledVector(up,-up.y).normalize();
          const side = up.clone().cross(north).normalize();
          side.applyAxisAngle(up, arc?.angle ?? 0);
          if (mode === 'limb') {
            eye.copy(vec(0.33,0.05,1).normalize().multiplyScalar(1.17));
            aim = vec(0.65, 0.32, 0.71);
            camera.fov = 60;
          } else {
            const cross = up.clone().cross(side);
            const pt = up.clone().multiplyScalar(render.radius);
            const height = mode === 'flare' ? 0.52 : arc?.height ?? 0.2;
            eye.copy(pt).addScaledVector(cross, 2.9 * height * render.radius)
              .addScaledVector(up,(mode === 'foot' ? 1.85 : 0.48) * height * render.radius);
            aim = pt.clone().addScaledVector(up, 0.52 * height * render.radius).applyMatrix4(spin.matrixWorld);
            eye.applyMatrix4(spin.matrixWorld);
            camera.up.copy(up).transformDirection(spin.matrixWorld);
            camera.fov = 45;
          }
        } else if (['aurora','veil','southern'].includes(mode)) {
          const tilt = view.tilt ?? view.planet.tilt;
          const point = (x, y, z) => vec(x, y, z).applyMatrix4(tilt.matrixWorld);
          const sign = mode === 'southern' ? -1 : 1;
          const scale = view.planet.oceanRadius ?? 1;
          eye.copy(point(-0.15, sign * 1.88, 0.81)).multiplyScalar(scale);
          aim = point(0, sign * 0.95, 0.19).multiplyScalar(scale);
          if (mode === 'veil') {
            eye.copy(point(-0.01, 1.108, 0.19)).multiplyScalar(scale);
            aim = point(0.11, 1.036, 0.31).multiplyScalar(scale);
            camera.fov = 60;
          }
          key = point(0.46, -sign * 0.64, -0.49);
        } else if (['storm', 'skim', 'pole', 'eye', 'nocturne', 'jet'].includes(mode)) {
          const s = view.planetMat.uniforms.uStorms.value[0];
          const up = mode === 'pole' ? vec(0, 1, 0) : vec(s.x, s.y, s.z);
          up.transformDirection(view.spin.matrixWorld);
          const axis = vec(0, 1, 0).transformDirection(view.tilt.matrixWorld);
          const side = axis.clone().cross(up);
          if (side.lengthSq() < 0.01) side.set(0, 0, 1).cross(up);
          side.normalize();
          const north = up.clone().cross(side).normalize();
          key = up.clone().multiplyScalar(0.63).addScaledVector(side, -0.86).addScaledVector(north, 0.5);
          camera.up.copy(north);
          eye.copy(up).multiplyScalar(mode === 'pole' ? 2.75 : mode === 'eye' ? 1.38 : mode === 'jet' ? 4.4 : 2.22);
          if (mode === 'skim' || mode === 'nocturne') {
            camera.up.copy(up);
            eye.copy(up).multiplyScalar(1.055).addScaledVector(north, -0.235);
            aim = up.clone().multiplyScalar(1.026);
            camera.fov = 55;
            key = up.clone().multiplyScalar(mode === 'skim' ? 0.31 : -0.31).addScaledVector(north, 1.).addScaledVector(side, -0.63);
          }
        } else if (mode === 'ring' || mode === 'ice' || mode === 'unlit') {
          const { inner, outer } = view.render?.rings ?? { inner: view.params.ringInner, outer: view.params.ringOuter };
          const point = (x, y, z) => vec(x, y, z).applyMatrix4((view.tilt ?? view.planet.tilt).matrixWorld);
          const h = mode === 'ice' ? 0.026 : mode === 'unlit' ? -0.29 : 0.35;
          eye.copy(point(0., h, (inner + 2 * outer) / 3));
          key = point(-0.89, 0.52, 0.38);
          aim = point(0.77, 0, inner - 0.32);
          camera.up.copy(point(0, 1, 0));
          camera.fov = 60;
        } else {
          const d = { wide: view.extent * 4.1, disc: 4.1, close: 1.82, macro: 1.23, eclipse: 4.8, side: view.extent * 3.4, top: view.extent * 4.1, deep: 2.6 }[mode];
          if (!d) throw Error('Unknown camera ' + mode);
          eye.set(0.32, 0.22, 1);
          if (mode === 'eclipse') key = vec(0.1, -0.04, -1);
          if (mode === 'side') eye.set(-1.0, 0.047, 0.42);
          if (mode === 'top') eye.set(-0.14, 1, 0.13);
          eye.normalize().multiplyScalar(d);
        }
        camera.lookAt(aim);
        if (tilt) camera.rotateX(tilt);
        stage.setSunDirection(key);
        camera.updateProjectionMatrix();
        stage.renderOnce(0);
        const gl = renderer.getContext();
        if (gl.isContextLost() || gl.getError()) throw Error('WebGL failure');
        return { position: camera.position.toArray(), sun: stage.sunDir.toArray(), fov: camera.fov,
          calls: renderer.info.render.calls, triangles: renderer.info.render.triangles };
      }, { mode });
      const file = `${arch}-${seed}-${grade}-${mode}.png`;
      const timing = opts.bench ? await page.evaluate(async frames => {
        const lab = window.__lab;
        const clock = lab.stage.time;
        const measured = await lab.bench(frames);
        lab.stage.time = clock;
        lab.stage.renderOnce(0);
        return measured;
      }, integer(opts.bench, 48, 'bench')) : undefined;
      row.images.push({ mode, file, ...stats, timing });
      await page.screenshot({ path: join(out, file) });
    }
    console.log(scene, traits.join(','));
  }
  await collectRejections(page, report.issues);
});
