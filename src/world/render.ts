import * as T from "three";
import { Sky } from "three/addons/objects/Sky.js";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { UnrealBloomPass } from "three/addons/postprocessing/UnrealBloomPass.js";
import { FXAAPass } from "three/addons/postprocessing/FXAAPass.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { ShaderPass } from "three/addons/postprocessing/ShaderPass.js";
import { VignetteShader } from "three/addons/shaders/VignetteShader.js";
import type { Catalog } from "./catalog";
import { landscape } from "./ground";

export function createView(map: Catalog) {
  const renderer = new T.WebGLRenderer({ powerPreference: "high-performance" });
  renderer.domElement.tabIndex = -1;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.needsUpdate = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  renderer.toneMapping = T.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.41;
  document.body.append(renderer.domElement);

  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(70, 1, 0.08, 3500);
  const sun = new T.Vector3(-0.78, 0.32, 0.44).normalize();
  const sky = new Sky();
  sky.scale.setScalar(2000);
  const atmosphere = sky.material.uniforms;
  atmosphere.sunPosition.value.copy(sun);
  atmosphere.turbidity.value = 2.4;
  atmosphere.rayleigh.value = 1.6;
  atmosphere.mieCoefficient.value = 0.00075;
  atmosphere.mieDirectionalG.value = 0.72;
  atmosphere.cloudCoverage.value = 0.55;
  atmosphere.cloudScale.value = 0.0012;
  const pmrem = new T.PMREMGenerator(renderer);
  // Directional light supplies direct sunlight. Keep the solar disc out of reflections.
  atmosphere.showSunDisc.value = 0;
  scene.environment = pmrem.fromScene(new T.Scene().add(sky), 0, 0.1, 4000).texture;
  pmrem.dispose();
  // Limit the HDR peak feeding bloom without darkening the shaded facades.
  atmosphere.showSunDisc.value = 0.004;
  scene.environmentIntensity = 0.22;
  scene.fog = new T.FogExp2(0xd6dede, 0.00112);
  const light = new T.DirectionalLight(0xffdeb0, 3.6);
  light.castShadow = true;
  light.shadow.mapSize.set(2048, 2048);
  Object.assign(light.shadow.camera, { left: -190, right: 190, top: 190, bottom: -190, near: 1, far: 850 });
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.normalBias = 0.12;
  light.shadow.bias = -0.00015;
  light.shadow.radius = 2;
  scene.add(sky, light, light.target, new T.HemisphereLight(0xd3ebff, 0xffd7b1, 0.92));
  const updateWater = landscape(scene, map, sun);

  const composer = new EffectComposer(renderer);
  // Reconstruct normals from the main depth buffer to avoid a second geometry pass.
  const depth = new T.DepthTexture(innerWidth, innerHeight);
  composer.readBuffer.depthTexture = depth;
  const ao = new GTAOPass(scene, camera, innerWidth, innerHeight, { depthTexture: depth });
  ao.updateGtaoMaterial({ radius: 3, thickness: 2, samples: 8 });
  ao.blendIntensity = 0.8;
  const vignette = new ShaderPass(VignetteShader);
  vignette.uniforms.offset.value = 0.58;
  vignette.uniforms.darkness.value = 1;
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(ao);
  composer.addPass(new UnrealBloomPass(new T.Vector2(1, 1), 0.028, 0.12, 2.2));
  composer.addPass(vignette);
  composer.addPass(new OutputPass());
  composer.addPass(new FXAAPass());
  function resize() {
    camera.aspect = innerWidth / innerHeight;
    camera.fov = camera.aspect < 1 ? 82 : 70;
    camera.updateProjectionMatrix();
    const ratio = Math.min(devicePixelRatio, 1.5, 2048 / Math.max(innerWidth, innerHeight));
    renderer.setPixelRatio(ratio);
    renderer.setSize(innerWidth, innerHeight);
    composer.setPixelRatio(ratio);
    composer.setSize(innerWidth, innerHeight);
    ao.setSize(Math.ceil(innerWidth * ratio / 2), Math.ceil(innerHeight * ratio / 2));
  }
  resize();
  addEventListener("resize", resize);

  function render(now: number, dt: number, target: T.Vector3) {
    sky.position.copy(camera.position);
    if (light.target.position.distanceTo(target) > 12) {
      light.target.position.copy(target);
      light.position.copy(target).addScaledVector(sun, 420);
      renderer.shadowMap.needsUpdate = true;
    }
    updateWater(camera, now / 1000);
    atmosphere.time.value = now / 1000;
    composer.render(dt);
  }
  return { scene, camera, renderer, render };
}
