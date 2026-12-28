import { join } from 'node:path';
import { collectRejections, identity, integer, observePage, options, readyLab, run } from './common.mjs';

// Play the same timed inputs against the real camera, sampler and renderer
// regardless of refresh rate. flight.mjs covers keyboard, saves and the HUD.
await run('routes', options(), async ({ browser, url, out, report, opts }) => {
  const viewport = { width: integer(opts.width,1280,'width'), height: integer(opts.height,720,'height') };
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await observePage(page, report.issues, report.notes);
  await readyLab(page, url, { q: opts.quality ?? 'high', arch: 'jovian' });
  const result = report.result = { viewport, renderer: await identity(page), cases: [] };
  const scenes = opts.positional.length ? opts.positional : ['skyisles:2','cylinder:13','comet:2','tempest:2'];
  const times = (opts.times ?? '0,1.5,3,4,5.5,7.5').split(',').map(Number);
  for (const scene of scenes) {
    const [arch,s='7',g='3'] = scene.split(':');
    const seed = integer(s,7,'seed',0);
    const grade = integer(g,3,'grade',0);
    const data = await page.evaluate(async ({ arch,seed,grade }) => {
      const lab = window.__lab;
      const { stage } = lab;
      const { camera, scene } = stage;
      const [{ ScoutCraft },{ HabitatFlight },{ SurfaceFlight },{ OrbitalFlight }] = await Promise.all(
        ['ScoutCraft','HabitatFlight','SurfaceFlight','OrbitalFlight'].map(name => import('./src/explore/'+name+'.ts')));
      stage.time = 0;
      const spec = await lab.load(arch,seed,grade);
      const view = lab.views()[0];
      stage.freeCamera = false;
      camera.position.set(.5,.25,1).setLength(view.extent*4.5);
      camera.up.set(0,1,0);
      camera.fov = 35;
      camera.lookAt(0,0,0);
      camera.updateProjectionMatrix();
      stage.renderOnce(0);
      const craft = new ScoutCraft();
      const setSun = v => stage.setSunDirection(v);
      const traits = spec.traits.map(id => ({ id, name: id }));
      const f = arch === 'cylinder' ? new HabitatFlight(view,craft)
        : spec.family === 'terrestrial' ? new SurfaceFlight(view,spec,6371,stage.sunDir,setSun,true,craft)
          : new OrbitalFlight(view,scene,spec,1000,stage.sunDir,setSun,traits,craft);
      f.syncOrbitPose(camera.position,camera.up,35,camera.quaternion);
      const input = { turn:0, climb:0, lookYaw:0, lookPitch:0, boost:false, brake:false };
      const lead = f.kind === 'surface' ? 2.15 : f.kind === 'habitat' ? 3.04 : 1.9;
      let at = -lead;
      const step = dt => {
        at += dt;
        const b = .5+.5*Math.cos(Math.PI*Math.min(at/lead,0));
        f.setDiveBlend(b);
        input.climb = at>0 && at<2.6 ? -1 : at>6 ? 1 : 0;
        input.turn = at>1.2 && at<1.83 ? .65 : 0;
        input.boost = at>1 && at<3.41;
        input.brake = at>4.5 && at<5.9;
        if (at>=3.51 && at<6.1) f.setViewMode('cockpit');
        else if (f.telemetry.viewMode === 'cockpit') f.setViewMode('chase');
        f.update(stage.time,dt,input,camera,stage.viewport.width,stage.viewport.height);
        camera.updateMatrixWorld();
      };
      window.__route = {
        capture(t) {
          if (t<at-.00001) throw Error('Times must be in increasing order after '+at);
          // Skip rasterisation between samples, never skip a physics step.
          while (at<t-.00001) {
            const dt = Math.min(1/60,t-at);
            stage.time += dt;
            view.update(stage.time,dt,camera);
            step(dt);
          }
          stage.renderOnce(0);
          const gl = stage.renderer.getContext();
          if (gl.isContextLost() || gl.getError()) throw Error('WebGL failure');
          const p = craft.root.getWorldPosition(camera.position.clone()).project(camera);
          return { t, eye:camera.position.toArray(), ndc:p.toArray(), telemetry:{ ...f.telemetry } };
        },
        dispose() { f.dispose(); craft.dispose(); },
      };
      return { lead, traits:spec.traits };
    },{ arch,seed,grade });
    const row = { arch,seed,grade,...data, images:[] };
    result.cases.push(row);
    for (const t of times) {
      const stats = await page.evaluate(t => window.__route.capture(t),t);
      const file = `${arch}-${seed}-${grade}-${t}.png`;
      await page.screenshot({ path: join(out,file) });
      row.images.push({ file,...stats });
    }
    await page.evaluate(() => window.__route.dispose());
    console.log(scene);
  }
  await collectRejections(page,report.issues);
});
