import * as T from "three";
import type { Catalog } from "./catalog";

// Bake overlapping pools once, keeping the cost independent of the number of streetlights.
export function streetlights(map: Catalog, night: boolean) {
  if (!night || !map.lamps?.length) return;
  const canvas = document.createElement("canvas");
  canvas.width = map.width;
  canvas.height = map.height;
  const ctx = canvas.getContext("2d")!;
  ctx.globalCompositeOperation = "lighter";
  for (const [x, z] of map.lamps) {
    const pool = ctx.createRadialGradient(x, z, 0, x, z, 15);
    pool.addColorStop(0, "#fff");
    pool.addColorStop(0.38, "#999");
    pool.addColorStop(1, "#000");
    ctx.fillStyle = pool;
    ctx.fillRect(x - 15, z - 15, 30, 30);
  }
  const texture = new T.CanvasTexture(canvas);
  texture.flipY = false;
  const size = new T.Vector2(map.width, map.height);
  const lit = new WeakSet<T.MeshStandardMaterial>();
  return (material: T.MeshStandardMaterial) => {
    if (lit.has(material)) return;
    lit.add(material);
    if (material.name === "Lamp diffuser") {
      material.emissive.set(0xffdaa2);
      material.emissiveIntensity = 28;
    }
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + "-streetlights";
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      shader.uniforms.poolMap = { value: texture };
      shader.uniforms.poolSize = { value: size };
      shader.vertexShader = "varying vec3 lampWorld;\n" + shader.vertexShader.replace(
        "#include <project_vertex>", `
        #include <project_vertex>
        lampWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;
      `);
      shader.fragmentShader = `varying vec3 lampWorld;
        uniform sampler2D poolMap;
        uniform vec2 poolSize;
        ` + shader.fragmentShader.replace("#include <opaque_fragment>", `
          float pool = texture2D(poolMap, lampWorld.xz / poolSize).r;
          float falloff = 1.0 - smoothstep(2.5, 9.0, lampWorld.y);
          outgoingLight += diffuseColor.rgb * vec3(1.42, 0.99, 0.65) * pool * falloff * (1.0 - 0.44 * diffuseColor.g);
          #include <opaque_fragment>
        `);
    };
  };
}

export type Streetlights = ReturnType<typeof streetlights>;
