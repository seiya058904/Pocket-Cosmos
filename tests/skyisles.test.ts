import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, MeshBasicMaterial, Raycaster, Vector3 } from 'three';
import { buildSkyIsles } from '../src/bodies/terrestrial/worlds';
import { isSkyChart, skyRadius } from '../src/bodies/terrestrial/skyChart';
import { skyGeometry } from '../src/bodies/terrestrial/skyGeometry';
import { SurfaceSampler, type GroundSample } from '../src/explore/SurfaceSampler';
import { effectiveHeightScale, type PlanetParams } from '../src/planet/params';
import { appraise } from '../src/cosmos/appraisal';
import { buildSpec } from '../src/cosmos/buildSpec';
import { loadCatalog } from '../src/cosmos/catalog';
import { Game } from '../src/cosmos/game';
import { newSave, type CollectionItem } from '../src/save/schema';
import { exportSaveText, MemoryStorage, SaveStore } from '../src/save/store';

test('cliff rims, forests and rooftops sit inside the same clearance model at all sites', async () => {
  const mat = new MeshBasicMaterial();
  const witness = {} as GroundSample;
  const collector = new Set<string>();
  const p = new Vector3(), xf = new Matrix4();
  for (const seed of [1,2,3,5]) {
    const {render} = buildSkyIsles(seed,3);
    const chart = render.sky;
    assert.ok(isSkyChart(chart));
    collector.add(chart.style);
    const params = render.planet as PlanetParams;
    const relief = effectiveHeightScale(params);
    const r = 1+params.seaLevel*relief;
    const sampler = new SurfaceSampler(null,params,r,relief,.85,[],{},chart);
    const geo = await skyGeometry(chart,r,true,mat);
    assert.ok(geo);
    assert.equal(!!geo.temples,chart.style==='hanging_gardens');
    assert.ok(geo.forest.count>0 && geo.mist);
    let margin = Infinity;
    for (const mesh of [geo.mass,geo.crags,geo.forest,geo.temples]) {
      if (!mesh) continue;
      const pos = mesh.geometry.getAttribute('position');
      for (let i=0;i<('count' in mesh ? mesh.count : 1);i++) {
        if ('getMatrixAt' in mesh) mesh.getMatrixAt(i,xf);
        else xf.identity();
        for (let j=0;j<pos.count;j+=7) {
          p.fromBufferAttribute(pos,j).applyMatrix4(xf);
          const radius = p.length();
          p.normalize();
          const hit = sampler.sample(p.x,p.y,p.z,witness);
          margin = Math.min(margin,hit.ceilingRadius-radius);
        }
      }
    }
    assert.ok(margin > 0,chart.style+' clearance '+margin);
    assert.equal(sampler.maxSurfaceRadius,skyRadius(chart));
    const pos = geo.water.getAttribute('position');
    const flow = geo.water.getAttribute('aFlow');
    let outlets = 0;
    for (let j=0;j<pos.count;j++) {
      if (flow.getZ(j)<0 || flow.getY(j)!==1 || flow.getX(j)!==0) continue;
      outlets++;
      p.fromBufferAttribute(pos,j);
      assert.ok(p.length()<r+.005 && p.length()>r-.01);
    }
    assert.equal(outlets,chart.islands.reduce((sum,i)=>sum+i.streams,0));
  }
  assert.equal(collector.size,4);
});

test('a river remains open from the spring to the lip even on a tight bend', async () => {
  const mat = new MeshBasicMaterial();
  const p = new Vector3(), down = new Vector3();
  for (const seed of [1,2,3,5,6,7,8,11]) {
    const {render} = buildSkyIsles(seed,3);
    const chart = render.sky;
    assert.ok(isSkyChart(chart));
    const island = chart.islands[0];
    const geo = await skyGeometry({style:chart.style,islands:[island]},1.02,true,mat);
    assert.ok(geo);
    const pos = geo.water.getAttribute('position');
    const flow = geo.water.getAttribute('aFlow');
    const ray = new Raycaster();
    down.set(...island.dir).normalize().negate();
    for (let j=0;j<pos.count;j++) {
      if (flow.getZ(j)<0 || flow.getY(j)>=0 || flow.getX(j)!==0) continue;
      p.fromBufferAttribute(pos,j);
      ray.set(p.addScaledVector(down,-.08),down);
      const hit = ray.intersectObject(geo.mass,false)[0];
      assert.ok(!hit || hit.distance >= .07999,seed+' river covered at '+flow.getY(j)+' by '+(.08-hit?.distance));
    }
  }
});

test('import repairs chart and terrain independently, without changing the appraisal or a custom layout', async () => {
  const catalog = await loadCatalog();
  const entry = catalog.archetype('skyisles')!;
  const spec = buildSpec(entry,2,3);
  const custom = buildSpec(entry,5,3);
  const features = await catalog.family('terrestrial')!.measure(custom);
  const appraisal = appraise(custom,features,catalog.traitsOf('terrestrial'));
  const source = custom.render.sky;
  assert.ok(isSkyChart(source));
  source.islands[0].base = 1.313;
  const planet = { ...spec.render.planet as PlanetParams, cGrass:'#dd33aa', spinSpeed:.036 };
  const collection: CollectionItem[] = [
    { sky:source, variant:source.style },
    { planet, sky:{style:'bad',islands:[{}]}, variant:'hanging_gardens' },
    { planet, sky:source, variant:source.style },
  ].map((render,index) => ({
    id:'test'+index,index,spec:{ ...spec,id:'test'+index,render },appraisal,
    acquiredAt:12,discoveredAt:11,tier:1,
  }));
  const storage = new MemoryStorage();
  const open = () => new Game({catalog,store:new SaveStore({storage,onWarning:()=>{}})});
  const data = {...newSave(17,1,[1,0,0,0],0),collection};
  const result = open().importSave(exportSaveText(data));
  assert.ok(result.ok);
  const saved = open().museum;
  for (const [index,item] of saved.entries()) {
    assert.equal(item.spec.id,collection[index].spec.id);
    assert.equal(item.spec.name,spec.name);
    assert.deepEqual(item.appraisal,appraisal);
    assert.equal(item.spec.render.variant,'hanging_gardens');
    assert.ok(isSkyChart(item.spec.render.sky));
    assert.equal(item.spec.render.sky.style,'hanging_gardens');
    if (index!==1) assert.deepEqual(item.spec.render.sky,source);
    if (index!==0) assert.deepEqual(item.spec.render.planet,planet);
  }
  assert.equal(saved.length,3);
});
