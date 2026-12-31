import { reflectPuddles } from "./puddles";
import { elevationAt } from "./walking";
import * as T from "three/webgpu";
import { lakeFreeze, snowCover, breeze, dampSoil, density, mist, rainfall, skyLayers, wetness } from "./atmosphere";
import { velocity, cameraPosition, time, smoothstep, vec2, instancedBufferAttribute, uniform, vec3, mrt, metalness, normalView, output, pass, roughness, renderOutput, rtt, uv, vec4 } from "three/tsl";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import { contactLight, grade, lens, meter, photograph, shaftColor, shaftOrigin, sunlightField } from "./optics";
import { ssgi } from "three/addons/tsl/display/SSGINode.js";
import { lensflare } from "three/addons/tsl/display/LensflareNode.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { CSMShadowNode } from "three/addons/csm/CSMShadowNode.js";
import { traa } from "three/addons/tsl/display/TRAANode.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { smaa } from "three/addons/tsl/display/SMAANode.js";
import { pixelRatio, type Preset } from "../quality";
import type { SkyState } from "../weather";
import type { Catalog } from "./catalog";
import { streetlights } from "./lighting";
import { closeDetail } from "./surfaces";
import { canopyLight, sunRay, sunlight } from "./foliage";
import { shelter } from "./shelter";
import { wildlife } from "./wildlife";
import { landscape } from "./ground";

async function initRenderer(forceWebGL: boolean) {
  const renderer = new T.WebGPURenderer({ powerPreference: "high-performance", forceWebGL });
  await renderer.init();
  return renderer;
}

export async function createView(map: Catalog, campus: "eda" | "lingshui" | "panjin", forceWebGL: boolean) {
  // Three handles WebGPU → WebGL2. A failed forced WebGL2 needs a fresh canvas.
  const renderer = forceWebGL ? await initRenderer(true).catch(() => initRenderer(false)) : await initRenderer(false);
  const gpu = renderer.coordinateSystem === T.WebGPUCoordinateSystem;
  renderer.domElement.tabIndex = -1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.41;
  document.body.append(renderer.domElement);

  const scene = new T.Scene();
  const animals = wildlife(scene, map, campus);
  const camera = new T.PerspectiveCamera(70, 1, 0.24, 11000);
  const projectedSun = new T.Vector3();
  const sun = new T.Vector3(-0.78, 0.32, 0.44).normalize();
  const sky = new SkyMesh();
  sky.scale.setScalar(5500);
  sky.sunPosition.value.copy(sun);
  sky.turbidity.value = 2.4;
  sky.rayleigh.value = 1.6;
  sky.mieCoefficient.value = 0.00075;
  sky.mieDirectionalG.value = 0.72;
  sky.cloudCoverage.value = 0.39;
  sky.cloudScale.value = 0.0012;
  const pmrem = new T.PMREMGenerator(renderer);
  // Directional light supplies direct sunlight. Keep the solar disc out of reflections.
  sky.showSunDisc.value = 0;
  const dome = new T.Mesh(sky.geometry, sky.material);
  dome.scale.copy(sky.scale);
  const probe = new T.Scene().add(dome);
  let environment: ReturnType<typeof pmrem.fromScene> | undefined;
  let changed = true, age = 0;
  function reflectSky(dt: number) {
    age += dt;
    if (!current?.ultra && environment && (age < 0.6 || (!changed && (!current?.volume || age < 18)))) return;
    const disc = sky.showSunDisc.value;
    try {
      sky.showSunDisc.value = 0;
      environment = pmrem.fromScene(probe, 0, 0.1, camera.far, { renderTarget: environment });
      scene.environment = environment.texture;
      changed = false;
      age = 0;
    } finally {
      sky.showSunDisc.value = disc;
    }
  }
  // Limit the HDR peak feeding bloom without darkening the shaded facades.
  sky.showSunDisc.value = 0.004;
  scene.environmentIntensity = 0.22;
  scene.fog = new T.FogExp2(0xd6dede, 0.00112);
  const light = new T.DirectionalLight(0xffdeb0, 3.6);
  light.castShadow = true;
  light.shadow.autoUpdate = false;
  // Keep the target stable. Resizing it leaves stale depth bindings on WebGL2 in r187.
  light.shadow.mapSize.setScalar(2048);
  Object.assign(light.shadow.camera, { near: 1, far: 850 });
  light.shadow.normalBias = 0.12;
  light.shadow.bias = -0.00015;
  light.shadow.radius = 2;
  const ambient = new T.HemisphereLight(0xd3ebff, 0xffd7b1);
  const lampStrength = uniform(0);
  const lights = streetlights(map, lampStrength);
  const landscapeFrame = landscape(scene, map, sun, lights, gpu);
  const clouds = skyLayers(sky, camera, light, new T.Vector3(map.width / 2, 0, map.height / 2));
  // Keep the standard light intact. Resizing a live depth attachment breaks WebGL2 bindings.
  const cinema = new T.DirectionalLight();
  Object.assign(cinema, { colorNode: clouds.colorNode });
  cinema.target = light.target;
  cinema.castShadow = true;
  cinema.shadow.mapSize.setScalar(4096);
  cinema.shadow.normalBias = 0.035;
  cinema.shadow.bias = -0.00004;
  cinema.shadow.camera.far = 1100;
  const cascades = new CSMShadowNode(cinema, { cascades: 4, maxFar: 300, lightMargin: 420 });
  cascades.fade = true;
  Object.assign(cinema.shadow, { shadowNode: cascades });
  for (const object of [sky, cinema, ambient]) object.layers.enable(1);
  const cover = shelter(map, scene);
  const rain = precipitation(false, cover), snow = precipitation(true, cover);
  scene.add(sky, light, light.target, ambient, rain.sprite, snow.sprite);
  const strength = uniform(0.028);
  const threshold = uniform(2.2);
  let weather: SkyState;
  let baseline = renderer.toneMappingExposure;
  let elapsed = 0;

  function setSky(state: SkyState) {
    changed = true;
    weather = state;
    const { night, twilight, haze, direct, diffuse, flux } = state;
    canopyLight.value = twilight;
    sunRay.value.copy(state.sun);
    sunlight.value = twilight * direct;
    clouds.set(state);
    sky.sunPosition.value.copy(state.sun);
    const source = night ? state.moon : state.sun;
    sun.set(source.x, Math.max(0.06, source.y), source.z).normalize();
    sky.turbidity.value = 2.4 + state.clouds * 3 + haze * 6;
    sky.mieCoefficient.value = 0.00075 + haze * 0.002;
    sky.showSunDisc.value = 0.004 * direct;
    const amber = 1 - T.MathUtils.smoothstep(state.sun.y, 0, 0.28);
    baseline = 0.82 - twilight * (0.37 + flux * 0.08);
    mist.value.set(0x293e66).lerp(new T.Color(0xd6dede).lerp(new T.Color(0xf5ad87), amber * 0.62)
      .lerp(new T.Color(0xc6b399), haze * 0.7), twilight);
    density.value = state.extinction;
    const fog = scene.fog as T.FogExp2;
    fog.color.copy(mist.value);
    fog.density = density.value * 0.78;
    scene.environmentIntensity = 0.045 + twilight * (0.12 + flux * 0.12);
    ambient.intensity = 0.33 + twilight * (0.43 + diffuse * 0.88);
    const moonlight = (1 - Math.cos(state.phase * Math.PI * 2)) * Math.max(0, state.moon.y);
    light.color.set(0xabcaff).lerp(new T.Color(0xffeed3).lerp(new T.Color(0xff9554), amber), twilight);
    light.intensity = night ? (0.14 + moonlight * 0.28) * (1 - state.clouds * 0.7)
      : 4.3 * direct * twilight * Math.min(1, sun.y * 5);
    light.shadow.radius = 1.5 + 2.5 * (1 - direct);
    light.position.copy(light.target.position).addScaledVector(sun, 420);
    light.shadow.needsUpdate = true;
    lampStrength.value = 1 - T.MathUtils.smoothstep(twilight, 0.24, 0.75);
    strength.value = 0.028 + lampStrength.value * 0.077;
    threshold.value = 1 + twilight * 1.2;
    lakeFreeze.value = state.ice;
    snowCover.value = Math.min(1, state.snowDepth / 0.08);
    wetness.value = Math.max(wetness.value, state.wetness);
    dampSoil.value = state.moisture;
    rainfall.value = state.rain;
  }

  // Only the reflection path allocates the extra normal/gloss attachment.
  function effects(preset: Preset) {
    const world = pass(scene, camera);
    const motion: Record<string, T.Node> = preset.ultra ? { velocity } : {};
    if (preset.ssr || preset.ultra) {
      const gloss = metalness.greaterThan(0.1).select(roughness.oneMinus(), 0);
      world.setMRT(mrt({ output, surface: vec4(normalView, gloss), ...motion }));
    }
    const color = world.getTextureNode();
    const depth = world.getTextureNode("depth");
    const surface = preset.ssr || preset.ultra ? world.getTextureNode("surface") : null;
    const reflection = preset.ssr && surface ? ssr(color, depth, surface as unknown as T.Node<"vec3">, {
      metalnessNode: surface.a, roughnessNode: surface.a.oneMinus(), camera,
    }) : null;
    if (reflection) {
      reflection.resolutionScale = preset.ultra ? 1 : 0.5;
      reflection.quality.value = preset.ultra ? 1 : 0.5;
      reflection.maxDistance.value = 45;
      reflection.intensity.value = 0.35;
    }
    // r187 also accepts null to reconstruct normals from depth.
    const occlusion = preset.ao ? ao(depth, surface!, camera) : null;
    if (occlusion) {
      occlusion.radius.value = 3;
      occlusion.thickness.value = 2;
      occlusion.samples.value = preset.ultra ? 32 : 8;
      occlusion.resolutionScale = preset.ultra ? 1 : 0.5;
    }
    const exposure = preset.ultra ? meter(renderer, color.value) : null;
    const bounce = preset.ultra && surface ? ssgi(color, depth, surface, camera) : null;
    if (bounce) {
      bounce.sliceCount.value = 3;
      bounce.stepCount.value = 16;
      bounce.radius.value = 4;
      bounce.giIntensity.value = 0.55;
      bounce.useTemporalFiltering = true;
    }
    const base = reflection ? color.rgb.add(reflection.rgb) : color.rgb;
    const lit = bounce ? base.add(bounce.getGINode().rgb.mul(color.rgb.clamp())) : base;
    if (preset.ultra && occlusion) occlusion.radius.value = 0.48;
    const shaded = occlusion ? lit.mul(occlusion.getTextureNode().r.mul(0.8).add(0.2)) : lit;
    const glow = preset.bloom ? bloom(color, strength, 0.12, threshold) : null;
    const shafts = preset.ultra ? sunlightField(depth, camera) : null;
    const contact = shafts && preset.ao ? shaded.mul(shafts.a.mul(0.28).oneMinus()) : shaded;
    const fogged = clouds.groundFog(contact, depth.r);
    const veiled = shafts ? fogged.add(shafts.rgb) : fogged;
    const hdr = glow ? veiled.add(glow.rgb) : veiled;
    const flare = preset.ultra && preset.bloom ? lensflare(color, { threshold: uniform(3.6), downSampleRatio: 4 }) : null;
    const illuminated = flare ? hdr.add(flare.getTextureNode().rgb.mul(lens.flare)) : hdr;
    const vignette = uv().sub(0.5).length().pow(2).mul(preset.ultra ? lens.vignette : 0.3364).oneMinus();
    // Own the input explicitly so switching effects releases its full-size target.
    const capture = import.meta.env.MODE === "director" && preset.ultra ?
      rtt(vec4(illuminated, 1), null, null, { depthBuffer: false }) : null;
    const image = capture ? photograph(capture, depth, world.getTextureNode("velocity"), camera).rgb : illuminated;
    const linear = vec4(image.mul(vignette), 1);
    const morphological = preset.volume && !preset.ultra;
    const display = morphological ? linear : renderOutput(linear);
    const input = rtt(preset.ultra ? grade(display) : display, null, null, { depthBuffer: false });
    const temporal = preset.ultra ? traa(input, depth, world.getTextureNode("velocity"), camera) : null;
    const edges = morphological ? smaa(input) : null;
    const pipeline = new T.RenderPipeline(renderer, edges ? renderOutput(edges) : temporal ?? fxaa(input));
    pipeline.outputColorTransform = false;
    return {
      pipeline, exposure,
      dispose() {
        pipeline.dispose();
        temporal?.dispose();
        edges?.dispose();
        bounce?.dispose();
        exposure?.dispose();
        flare?.dispose();
        capture?.dispose();
        input.dispose();
        glow?.dispose();
        occlusion?.dispose();
        reflection?.dispose();
        world.dispose();
      },
    };
  }
  let active: ReturnType<typeof effects>;
  let current: Preset | undefined;
  function resize(width: number, height: number, preset: Preset) {
    camera.aspect = width / height;
    camera.fov = camera.aspect < 1 ? 82 : 70;
    camera.updateProjectionMatrix();
    renderer.setDrawingBufferSize(width, height, pixelRatio(preset, width, height));
    if (preset.ultra) {
      cascades.maxFar = preset.shadow;
      if (cascades.camera) cascades.updateFrustums();
    }
    if (preset === current) return;
    if (preset.ultra !== !!current?.ultra) {
      scene.remove(preset.ultra ? light : cinema);
      scene.add(preset.ultra ? cinema : light);
    }
    if (!current || current.ultra !== preset.ultra || current.volume !== preset.volume || current.ssr !== preset.ssr || current.ao !== preset.ao || current.bloom !== preset.bloom) {
      active?.dispose();
      changed = true;
      clouds.quality(preset.volume, preset.ultra);
      active = effects(preset);
    }
    current = preset;
    closeDetail.value = preset.ultra ? 1 : 0;
    const radius = preset.shadow;
    Object.assign(light.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.needsUpdate = true;
  }

  function render(target: T.Vector3, dt: number) {
    if (import.meta.env.MODE === "director" && cascades.camera) cascades.updateFrustums();
    sky.position.copy(camera.position);
    if (light.target.position.distanceTo(target) > 12) {
      light.target.position.copy(target);
      light.position.copy(target).addScaledVector(sun, 420);
      light.shadow.needsUpdate = true;
    }
    if (current!.ultra) {
      camera.updateMatrixWorld();
      const source = projectedSun.copy(weather.sun).transformDirection(camera.matrixWorldInverse);
      const alignment = T.MathUtils.smoothstep(-source.z, 0.38, 0.86);
      if (alignment > 0) {
        source.applyMatrix4(camera.projectionMatrix);
        shaftOrigin.value.set(source.x * 0.5 + 0.5, 0.5 - source.y * 0.5);
      }
      contactLight.value = alignment * sunlight.value;
      shaftColor.value.copy(light.color).multiplyScalar(contactLight.value * 0.22);
      for (const [i, cascade] of cascades.lights.entries()) {
        if (cascade.shadow) cascade.shadow.radius = light.shadow.radius * (1.75 - i * 0.25);
      }
      cinema.position.copy(light.position);
      cinema.color.copy(light.color);
      cinema.intensity = light.intensity;
    }
    elapsed += dt;
    animals(target, elapsed, weather.ice);
    const pulse = (0.5 + 0.5 * Math.sin(elapsed * 1.24 + Math.sin(elapsed * 0.7))) ** 4;
    const { wind, gust } = weather;
    const speed = Math.hypot(wind.x, wind.z);
    breeze.value.set(wind.x, wind.z).multiplyScalar(1 + pulse * gust / Math.max(speed, 1)).clampLength(0, 24);
    // Rain wets the surface immediately. Residual films evaporate faster in sun and wind.
    const drying = 0.005 + weather.direct * weather.twilight * 0.014 + Math.min(speed, 14) * 0.001;
    wetness.value = Math.max(weather.wetness, wetness.value - drying * dt);
    if (weather.rain || weather.snow) cover.update(camera.position, elapsed);
    clouds.move(weather, dt, renderer);
    reflectSky(dt);
    const quality = current!.scale < 1 ? 0.45 : current!.scale === 1 ? 0.75 : 1;
    rain.move(camera, dt, weather.rain, quality);
    snow.move(camera, dt, weather.snow, quality);
    landscapeFrame(camera, renderer, current!.grass, weather.night, current!.ultra);
    if (!active.exposure || import.meta.env.MODE === "director") renderer.toneMappingExposure = baseline;
    reflectPuddles(renderer, scene, camera, current!.ultra && !!cascades.camera,
      elevationAt(map, camera.position.x, camera.position.z));
    active.pipeline.render();
    if (import.meta.env.MODE !== "director") active.exposure?.update(dt, baseline);
  }
  return { scene, camera, renderer, render, resize, lights, setSky, shadow: light.shadow, gpu };
}

function precipitation(snow: boolean, cover: ReturnType<typeof shelter>) {
  const count = snow ? 4600 : 7200;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = Math.random() * 24;
    positions[i + 1] = Math.random() * 12;
    positions[i + 2] = Math.random() * 24;
  }
  const offset = uniform(new T.Vector3());
  const rotation = uniform(0);
  const seed = instancedBufferAttribute<"vec3">(new T.InstancedBufferAttribute(positions, 3), "vec3");
  const material = new T.SpriteNodeMaterial({ transparent: true, depthWrite: false, color: 0xeaf6ff });
  const p = seed.add(offset).mod(vec3(24, 12, 24)).sub(vec3(12, 3, 12));
  const phase = seed.x.mul(13).add(time.mul(seed.z.mul(0.05).add(1)));
  const center = snow ? p.add(vec3(phase.sin(), phase.mul(2).cos().mul(0.26), phase.cos()).mul(0.28)) : p;
  material.positionNode = center;
  const variation = seed.y.mul(0.055).add(0.58);
  material.rotationNode = rotation;
  material.scaleNode = (snow ? vec2(0.057) : vec2(0.011, 0.21)).mul(variation);
  const radius = uv().sub(0.5).length();
  material.opacityNode = smoothstep(snow ? 0.16 : 0.04, 0.5, radius).oneMinus().mul(snow ? 0.97 : 0.65)
    .mul(cover.exposure(center.add(cameraPosition))).mul(smoothstep(0.45, 1.8, p.length())).mul(smoothstep(8, 12, p.length()).oneMinus());
  const sprite = new T.Sprite(material);
  sprite.frustumCulled = false;
  const velocity = new T.Vector3(), drift = new T.Vector3(), inverse = new T.Quaternion();
  const span = new T.Vector3(24, 12, 24);
  function move(camera: T.Camera, dt: number, amount: number, quality: number) {
    sprite.visible = amount > 0;
    if (!sprite.visible) return;
    sprite.count = Math.max(1, Math.round(count * amount * quality));
    sprite.position.copy(camera.position);
    const carry = snow ? 0.8 : 0.5;
    velocity.set(breeze.value.x * carry, snow ? -1.15 : -7 - 4 * amount, breeze.value.y * carry);
    drift.addScaledVector(velocity, dt);
    const at = offset.value.copy(drift).sub(camera.position);
    at.x = T.MathUtils.euclideanModulo(at.x, span.x);
    at.y = T.MathUtils.euclideanModulo(at.y, span.y);
    at.z = T.MathUtils.euclideanModulo(at.z, span.z);
    velocity.applyQuaternion(inverse.copy(camera.quaternion).invert());
    rotation.value = Math.atan2(velocity.x, -velocity.y);
  }
  return { sprite, move };
}
