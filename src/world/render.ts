import * as T from "three/webgpu";
import { instancedBufferAttribute, uniform, vec3, mrt, metalness, normalView, output, pass, roughness, renderOutput, rtt, uv, vec4 } from "three/tsl";
import { SkyMesh } from "three/addons/objects/SkyMesh.js";
import { ssr } from "three/addons/tsl/display/SSRNode.js";
import { ao } from "three/addons/tsl/display/GTAONode.js";
import { bloom } from "three/addons/tsl/display/BloomNode.js";
import { fxaa } from "three/addons/tsl/display/FXAANode.js";
import { pixelRatio, type Preset } from "../quality";
import type { SkyState } from "../weather";
import type { Catalog } from "./catalog";
import { streetlights } from "./lighting";
import { landscape, snowCover } from "./ground";

export async function createView(map: Catalog) {
  const renderer = new T.WebGPURenderer({ powerPreference: "high-performance" });
  await renderer.init();
  const gpu = renderer.coordinateSystem === T.WebGPUCoordinateSystem;
  renderer.domElement.tabIndex = -1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.41;
  document.body.append(renderer.domElement);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(70, 1, 0.24, 11000);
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
  scene.environment = pmrem.fromScene(new T.Scene().add(sky), 0, 0.1, camera.far).texture;
  pmrem.dispose();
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
  const drops = precipitation();
  scene.add(sky, light, light.target, ambient, drops.sprite);
  const strength = uniform(0.028);
  const threshold = uniform(2.2);
  const velocity = new T.Vector3();
  const viewVelocity = new T.Vector3();
  const inverseView = new T.Quaternion();
  const drift = new T.Vector3();
  const span = new T.Vector3(24, 12, 24);

  function setSky(state: SkyState) {
    const { night, clouds, fog, precipitation } = state;
    if (night) sun.set(-0.78, 0.32, 0.44);
    else sun.set(state.sun.x, Math.max(0.06, state.sun.y), state.sun.z);
    sun.normalize();
    sky.sunPosition.value.copy(sun);
    sky.cloudCoverage.value = clouds;
    sky.turbidity.value = 2.4 + clouds * 6;
    sky.showSunDisc.value = 0.004 * (1 - clouds);
    sky.visible = !night;
    renderer.toneMappingExposure = night ? 0.82 : 0.41;
    scene.background = night ? new T.Color(0x233459) : null;
    const haze = scene.fog as T.FogExp2;
    haze.color.set(night ? 0x293e66 : 0xd6dede);
    haze.density = fog ? 0.009 : precipitation ? 0.003 : 0.00112 + clouds * 0.0006;
    scene.environmentIntensity = night ? 0.035 : 0.22;
    ambient.intensity = night ? 0.25 : 0.92;
    light.color.set(night ? 0xabcaff : 0xffdeb0);
    light.intensity = night ? 0.56 : 3.6 * (1 - clouds * 0.8) * Math.min(1, sun.y * 3);
    light.position.copy(light.target.position).addScaledVector(sun, 420);
    light.shadow.needsUpdate = true;
    lampStrength.value = night ? 1 : 0;
    strength.value = night ? 0.105 : 0.028;
    threshold.value = night ? 1 : 2.2;
    drops.sprite.visible = !!precipitation;
    if (precipitation === "snow") drops.size.value.setScalar(0.045);
    else drops.size.value.set(0.009, 0.1);
    const snow = precipitation === "snow";
    const carry = snow ? 0.8 : 0.5;
    velocity.set(state.wind.x * carry, snow ? -1.3 : -9, state.wind.z * carry);
    snowCover.value = Math.min(1, state.snowDepth / 0.08);
  }

  // Only the reflection path allocates the extra normal/gloss attachment.
  function effects(preset: Preset) {
    const world = pass(scene, camera);
    if (preset.ssr) {
      const gloss = metalness.greaterThan(0.1).select(roughness.oneMinus(), 0);
      world.setMRT(mrt({ output, surface: vec4(normalView, gloss) }));
    }
    const color = world.getTextureNode();
    const depth = world.getTextureNode("depth");
    const surface = preset.ssr ? world.getTextureNode("surface") : null;
    const reflection = surface && ssr(color, depth, surface as unknown as T.Node<"vec3">, {
      metalnessNode: surface.a, roughnessNode: surface.a.oneMinus(), camera,
    });
    if (reflection) {
      reflection.resolutionScale = 0.5;
      reflection.quality.value = 0.5;
      reflection.maxDistance.value = 45;
      reflection.intensity.value = 0.35;
    }
    // r187 also accepts null to reconstruct normals from depth.
    const occlusion = preset.ao ? ao(depth, surface!, camera) : null;
    if (occlusion) {
      occlusion.radius.value = 3;
      occlusion.thickness.value = 2;
      occlusion.samples.value = 8;
      occlusion.resolutionScale = 0.5;
    }
    const base = reflection ? color.rgb.add(reflection.rgb) : color.rgb;
    const shaded = occlusion ? base.mul(occlusion.getTextureNode().r.mul(0.8).add(0.2)) : base;
    const glow = preset.bloom ? bloom(color, strength, 0.12, threshold) : null;
    const hdr = glow ? shaded.add(glow.rgb) : shaded;
    const vignette = uv().sub(0.5).length().mul(0.58).pow(2).oneMinus();
    // Own the FXAA input explicitly so switching effects releases its full-size target.
    const input = rtt(renderOutput(vec4(hdr.mul(vignette), 1)), null, null, { depthBuffer: false });
    const pipeline = new T.RenderPipeline(renderer, fxaa(input));
    pipeline.outputColorTransform = false;
    return {
      pipeline,
      dispose() {
        pipeline.dispose();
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
    if (preset === current) return;
    if (!current || current.ssr !== preset.ssr || current.ao !== preset.ao || current.bloom !== preset.bloom) {
      active?.dispose();
      active = effects(preset);
    }
    current = preset;
    const radius = preset.shadow;
    Object.assign(light.shadow.camera, { left: -radius, right: radius, top: radius, bottom: -radius });
    light.shadow.camera.updateProjectionMatrix();
    light.shadow.needsUpdate = true;
  }

  function render(target: T.Vector3, dt: number) {
    sky.position.copy(camera.position);
    if (light.target.position.distanceTo(target) > 12) {
      light.target.position.copy(target);
      light.position.copy(target).addScaledVector(sun, 420);
      light.shadow.needsUpdate = true;
    }
    if (drops.sprite.visible) {
      drops.sprite.position.copy(camera.position);
      // Wrap a world-space particle field around the viewer without dragging it along during movement.
      drift.addScaledVector(velocity, dt);
      const phase = drops.offset.value.copy(drift).sub(camera.position);
      phase.x = T.MathUtils.euclideanModulo(phase.x, span.x);
      phase.y = T.MathUtils.euclideanModulo(phase.y, span.y);
      phase.z = T.MathUtils.euclideanModulo(phase.z, span.z);
      viewVelocity.copy(velocity).applyQuaternion(inverseView.copy(camera.quaternion).invert());
      drops.rotation.value = Math.atan2(viewVelocity.x, -viewVelocity.y);
    }
    landscapeFrame(camera, renderer, current!.grass, !sky.visible);
    active.pipeline.render();
  }
  return { scene, camera, renderer, render, resize, lights, setSky, shadow: light.shadow, gpu };
}

function precipitation() {
  const positions = new Float32Array(1800 * 3);
  for (let i = 0; i < positions.length; i += 3) {
    positions[i] = Math.random() * 24;
    positions[i + 1] = Math.random() * 12;
    positions[i + 2] = Math.random() * 24;
  }
  const offset = uniform(new T.Vector3());
  const rotation = uniform(0);
  const size = uniform(new T.Vector2());
  const seed = instancedBufferAttribute<"vec3">(new T.InstancedBufferAttribute(positions, 3), "vec3");
  const material = new T.SpriteNodeMaterial({
    transparent: true, opacity: 0.58, depthWrite: false, color: 0xeaf6ff,
  });
  material.positionNode = seed.add(offset).mod(vec3(24, 12, 24)).sub(vec3(12, 3, 12));
  material.rotationNode = rotation;
  material.scaleNode = size;
  const sprite = new T.Sprite(material);
  sprite.count = positions.length / 3;
  sprite.frustumCulled = false;
  return { sprite, offset, size, rotation };
}
