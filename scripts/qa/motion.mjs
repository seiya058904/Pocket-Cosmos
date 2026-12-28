import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { collectRejections, identity, integer, observePage, options, readyLab, run } from './common.mjs';

// Deterministic real renderer capture. This intentionally steps the lab by
// frame index. Use a live game capture and frame timers for responsiveness.
await run('motion', options(), async ({ browser, url, out, report, opts }) => {
  const viewport = { width: integer(opts.width, 1280, 'width'), height: integer(opts.height, 720, 'height') };
  if (viewport.width % 2 || viewport.height % 2) throw Error('Both frame dimensions must be even');
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await observePage(page, report.issues, report.notes);
  await readyLab(page, url, { q: opts.quality ?? 'high', arch: 'jovian' });
  const fps = integer(opts.fps, 24, 'fps');
  const frames = integer(opts.frames, fps * 4, 'frames', 2);
  const sheet = integer(opts.stills, 6, 'stills', 2);
  const samples = new Set(Array.from({length: sheet}, (_,i) => Math.round(i * (frames-1)/(sheet-1))));
  const scenes = opts.positional.length ? opts.positional : ['reddwarf:1:3:4.9:4.2', 'pulsar:7:3:5.7:4.8', 'binary:7:3:4.6:3.7'];
  const tour = opts.camera === 'tour';
  if (tour && opts.birth) throw new Error('A tour starts on the fully formed specimen');
  const output = join(out, 'motion.mp4');
  if (existsSync(output)) throw Error('Choose a fresh output folder for the recording');
  const result = report.result = { viewport, renderer: await identity(page), fps, frames, clock: 'manual', camera: tour ? 'tour' : 'orbit', cases: [] };
  const video = spawn('ffmpeg', ['-n', '-hide_banner', '-loglevel', 'error', '-f','image2pipe','-framerate', String(fps),
    '-vcodec','mjpeg','-i','pipe:0','-an','-vcodec','libx264','-pix_fmt','yuv420p','-preset','veryfast','-threads','6',
    '-crf','15','-movflags','+faststart', output], { windowsHide: true, stdio: ['pipe','ignore','inherit'] });
  let failure;
  video.stdin.on('error', error => { failure = error; });
  const done = once(video, 'close').catch(error => { failure = error; return [null]; });
  try {
    for (const scene of scenes) {
      const [arch, s='7', g='3', from, to, start='0', spin='0.43', elev='0.23', base='0'] = scene.split(':');
      const seed = integer(s, 7, 'seed', 0);
      const grade = integer(g, 3, 'grade', 0);
      const d = await page.evaluate(async ({ arch, seed, grade, tour }) => {
        const { stage } = window.__lab;
        stage.freeCamera = false;
        stage.time = 0;
        await window.__lab.load(arch, seed, grade);
        stage.camera.near = 0.006;
        stage.camera.far = 3000;
        stage.camera.fov = 35;
        stage.camera.updateProjectionMatrix();
        const view = window.__lab.views()[0];
        if (tour) {
          const { ExhibitTour, TOUR_SECONDS } = await import('/src/stage/ExhibitTour.ts');
          const { portraitFor } = await import('/src/stage/portrait.ts');
          const spec = window.__lab.current()[0];
          const camera = stage.camera;
          stage.time = 3.5;
          stage.setSunDirection(camera.up.clone().set(.62,.3,.72));
          stage.renderOnce(0);
          const { az, el, radius, fill, near } = portraitFor(spec, view.extent, stage.elapsed);
          const fit = stage.fitDistance(radius, fill);
          const pos = camera.position.set(Math.sin(az)*Math.cos(el), Math.sin(el), Math.cos(az)*Math.cos(el)).multiplyScalar(fit);
          camera.up.set(0, 1, 0);
          const focus = view.tourFocus?.(TOUR_SECONDS / 2);
          const path = new ExhibitTour(spec, view.extent, stage.elapsed, pos, camera.up, fit, focus);
          window.__sampleTour = p => {
            path.sample(p * TOUR_SECONDS, fit, near, camera.position, camera.up);
            window.__tourTilt = path.tilt ?? 0;
            return p * TOUR_SECONDS + 3.5;
          };
          return fit;
        }
        return view.extent * 4.2;
      }, { arch, seed, grade, tour });
      const cfg = tour ? { arch, seed, grade, tour } : { arch, seed, grade, from: +(from ?? d), to: +(to ?? d * 0.83),
        start: +start, spin: +spin, elev: +elev, base: +base, duration: Number(opts.birth ?? 0) };
      const row = { ...cfg, images: [] };
      result.cases.push(row);
      for (let i = 0; i < frames; i++) {
        if (failure) throw failure;
        const frame = await page.evaluate(({ i, frames, fps, cfg }) => {
          const lab = window.__lab;
          const { stage } = lab;
          const { camera, renderer } = stage;
          const p = i / (frames - 1);
          let dt;
          if (cfg.tour) {
            dt = window.__sampleTour(p) - stage.time;
          } else {
            const a = cfg.base + p * cfg.spin;
            const r = cfg.from + (cfg.to - cfg.from) * p*p*(3-2*p);
            camera.position.set(Math.sin(a),cfg.elev,Math.cos(a)).setLength(r);
            if (cfg.duration) lab.setReveal(Math.min(1, i / fps / cfg.duration));
            if (!i) stage.time = cfg.start;
            dt = i ? 1 / fps : 0;
          }
          camera.lookAt(0,0,0);
          if (cfg.tour) camera.rotateX(window.__tourTilt);
          stage.renderOnce(Math.max(0, dt));
          const gl = renderer.getContext();
          if (gl.isContextLost() || gl.getError()) throw Error('WebGL failure');
          return renderer.domElement.toDataURL('image/jpeg', 0.972).split(',')[1];
        }, { i, frames, fps, cfg });
        if (failure) throw failure;
        if (!video.stdin.write(Buffer.from(frame, 'base64'))) await once(video.stdin, 'drain');
        if (samples.has(i)) {
          const file = `${arch}-${seed}-${grade}-${i}.png`;
          await page.screenshot({ path: join(out, file) });
          row.images.push({i, file});
        }
      }
      console.log(scene);
    }
  } finally {
    video.stdin.end();
    const [code] = await done;
    if (failure) throw failure;
    if (code !== 0) throw Error('ffmpeg exited with code ' + code);
  }
  await collectRejections(page, report.issues);
});
