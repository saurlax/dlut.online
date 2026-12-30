import * as T from "three";
import { jumpHeight } from "./walking";
import { canvasFont } from "../font";
import type { Player } from "../network";

function visitor(player: Player) {
  const body = new T.Group();
  const color = new T.Color().setHSL(Number(player.name.slice(-2)) / 100, 0.55, 0.42);
  function part(geometry: T.BufferGeometry, shade: T.ColorRepresentation, x: number, y: number, z: number) {
    const mesh = new T.Mesh(geometry, new T.MeshStandardMaterial({ color: shade }));
    mesh.position.set(x, y, z);
    body.add(mesh);
    return mesh;
  }
  part(new T.CapsuleGeometry(0.22, 0.36), color, 0, 1.08, 0).scale.z = 0.78;
  part(new T.SphereGeometry(0.2), 0xeac2a1, 0, 1.548, 0);
  part(new T.SphereGeometry(0.207, 20, 12, 0, Math.PI * 2, 0, 1.36), 0x30282a, 0, 1.55, 0);
  part(new T.BoxGeometry(0.29, 0.36, 0.13), 0x344153, 0, 1.13, 0.19);
  const limbs = [-1, 1].map(sign => {
    part(new T.SphereGeometry(0.018), 0x202428, sign * 0.069, 1.55, -0.185);
    const arm = part(new T.CapsuleGeometry(0.073, 0.5), color, sign * 0.25, 1.28, 0);
    arm.geometry.translate(0, -0.23, 0);
    const leg = part(new T.CapsuleGeometry(0.098, 0.6), 0x253049, sign * 0.11, 0.8, 0);
    leg.geometry.translate(0, -0.4, 0);
    return { sign, arm, leg };
  });
  const shadow = new T.Mesh(new T.CircleGeometry(0.34, 24),
    new T.MeshBasicMaterial({ color: 0x132429, transparent: true, opacity: 0.28, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.012;
  body.add(shadow);
  const label = document.createElement("canvas");
  label.width = 384;
  label.height = 80;
  const ctx = label.getContext("2d")!;
  const texture = new T.CanvasTexture(label);
  ctx.font = canvasFont(48, player.name, paintLabel);
  ctx.textAlign = "center";
  ctx.lineJoin = "round";
  ctx.strokeStyle = "#142128e6";
  ctx.lineWidth = 9;
  ctx.fillStyle = "white";
  function paintLabel() {
    ctx.clearRect(0, 0, label.width, label.height);
    ctx.strokeText(player.name, 192, 57);
    ctx.fillText(player.name, 192, 57);
    texture.needsUpdate = true;
  }
  paintLabel();
  texture.colorSpace = T.SRGBColorSpace;
  const tag = new T.Sprite(new T.SpriteMaterial({
    map: texture, sizeAttenuation: false, toneMapped: false, depthWrite: false,
  }));
  tag.center.set(0.5, 0);
  tag.position.y = 1.86;
  body.add(tag);
  body.position.set(player.x, player.y, player.z);
  body.rotation.y = player.yaw;
  return {
    body, tag, limbs, shadow, target: player, landsAt: 0,
    release() {
      body.removeFromParent();
      texture.dispose();
      tag.material.dispose();
      for (const item of body.children) {
        if (item instanceof T.Mesh) { item.geometry.dispose(); item.material.dispose(); }
      }
    },
  };
}

export function visitors(scene: T.Scene, elevation: (x: number, z: number) => number) {
  const actors = new Map<string, ReturnType<typeof visitor>>();
  return {
    sync(players: Player[]) {
      const present = new Set(players.map(p => p.id));
      for (const [id, actor] of actors) {
        if (!present.has(id)) { actor.release(); actors.delete(id); }
      }
      for (const p of players) {
        let actor = actors.get(p.id);
        if (!actor) {
          actor = visitor(p);
          scene.add(actor.body);
          actors.set(p.id, actor);
        }
        if (actor.target.revision !== p.revision) actor.body.position.set(p.x, p.y, p.z);
        actor.landsAt = p.jumpMs ? performance.now() + p.jumpMs : 0;
        actor.target = p;
      }
    },
    update(camera: T.Camera, now: number, dt: number, viewHeight: number) {
      const alpha = 1 - Math.exp(-14 * dt);
      const labelWidth = 2 * 116 / (viewHeight * camera.projectionMatrix.elements[5]);
      for (const { body, tag, limbs, shadow, landsAt, target } of actors.values()) {
        const dx = target.x - body.position.x, dz = target.z - body.position.z;
        body.position.x += dx * alpha;
        body.position.z += dz * alpha;
        const height = jumpHeight(landsAt - now);
        shadow.position.y = 0.012 - height;
        body.position.y = target.y + height + elevation(body.position.x, body.position.z);
        const angle = target.yaw - body.rotation.y;
        body.rotation.y += Math.atan2(Math.sin(angle), Math.cos(angle)) * alpha;
        const swing = Math.min(0.55, Math.hypot(dx, dz) * 1.8) * Math.sin(now / 94);
        for (const { sign, arm, leg } of limbs) {
          arm.rotation.x = swing * sign;
          leg.rotation.x = -swing * sign;
        }
        const distance = body.position.distanceTo(camera.position);
        tag.visible = distance < 32;
        tag.material.opacity = Math.min(1, Math.max(0, (32 - distance) / 8));
        tag.scale.set(labelWidth, labelWidth * 80 / 384, 1);
      }
    },
  };
}
