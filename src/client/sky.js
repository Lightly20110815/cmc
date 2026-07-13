/**
 * Sky: background color, fog color, sun/moon sprites and scene lights all
 * driven by the world's time of day.
 */
import * as THREE from 'three';
import { skyIntensity, sunAngle, isNight } from '../core/world/time.js';

const DAY_SKY = new THREE.Color(0x87bdec);
const NIGHT_SKY = new THREE.Color(0x0a0e1e);
const DUSK_SKY = new THREE.Color(0xd88a4e);

export class Sky {
  constructor(scene, uniforms) {
    this.scene = scene;
    this.uniforms = uniforms;
    this.skyColor = new THREE.Color();

    // real scene lights (used by entity-style meshes e.g. piston ghosts)
    this.ambient = new THREE.AmbientLight(0xffffff, 0.7);
    this.sun = new THREE.DirectionalLight(0xffffff, 1.6);
    scene.add(this.ambient, this.sun);

    // sun & moon quads
    const sunMat = new THREE.MeshBasicMaterial({ color: 0xfff1a8, fog: false });
    const moonMat = new THREE.MeshBasicMaterial({ color: 0xd8dcee, fog: false });
    this.sunMesh = new THREE.Mesh(new THREE.PlaneGeometry(30, 30), sunMat);
    this.moonMesh = new THREE.Mesh(new THREE.PlaneGeometry(20, 20), moonMat);
    scene.add(this.sunMesh, this.moonMesh);

    // stars
    const starGeo = new THREE.BufferGeometry();
    const pts = [];
    for (let i = 0; i < 420; i++) {
      const a = Math.random() * Math.PI * 2;
      const b = Math.acos(Math.random() * 2 - 1);
      const r = 380;
      pts.push(r * Math.sin(b) * Math.cos(a), Math.abs(r * Math.cos(b)) * 0.9 + 10, r * Math.sin(b) * Math.sin(a));
    }
    starGeo.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3));
    this.stars = new THREE.Points(starGeo, new THREE.PointsMaterial({
      color: 0xcfd6ff, size: 1.2, sizeAttenuation: false, transparent: true, fog: false
    }));
    scene.add(this.stars);
  }

  update(timeOfDay, cameraPos) {
    const s = skyIntensity(timeOfDay);
    const angle = sunAngle(timeOfDay);
    this.uniforms.sunLevel.value = s;

    // sky/fog color: blend night->day, tinge orange at dawn/dusk
    this.skyColor.copy(NIGHT_SKY).lerp(DAY_SKY, s);
    const duskiness = Math.max(0, 1 - Math.abs(s - 0.6) * 4);
    this.skyColor.lerp(DUSK_SKY, duskiness * 0.5);
    this.scene.background = this.skyColor;
    this.uniforms.fogColor.value.copy(this.skyColor);

    // scene lights track time too
    this.ambient.intensity = 0.35 + 0.5 * s;
    this.sun.intensity = 1.6 * s;
    const sx = Math.sin(angle), sy = Math.cos(angle);
    this.sun.position.set(sx * 100, sy * 100, 30);

    // sun/moon ride opposite ends of the same arc around the camera
    const R = 350;
    this.sunMesh.position.set(cameraPos.x + sx * R, cameraPos.y + sy * R, cameraPos.z + 40);
    this.moonMesh.position.set(cameraPos.x - sx * R, cameraPos.y - sy * R, cameraPos.z + 40);
    this.sunMesh.lookAt(cameraPos.x, cameraPos.y, cameraPos.z);
    this.moonMesh.lookAt(cameraPos.x, cameraPos.y, cameraPos.z);
    this.sunMesh.visible = sy > -0.3;
    this.moonMesh.visible = -sy > -0.3;
    this.stars.visible = isNight(timeOfDay);
    this.stars.position.copy(cameraPos);
  }
}
