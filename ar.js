// Medical Master — anchored WebXR AR (Android Chrome).
// Place on the floor with a tap; the model is pinned to an ARCore anchor so it stays put while you walk around.
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";

export async function supported() {
  try { return !!(navigator.xr && await navigator.xr.isSessionSupported("immersive-ar")); } catch (e) { return false; }
}

export async function startAR(url, ui) {
  // ui: {root, hint, onEnd, setStatus}
  const root = ui.root;
  const status = t => { ui.hint.textContent = t; };

  const reticle = new THREE.Mesh(new THREE.RingGeometry(.12, .15, 40).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: .9 }));
  reticle.matrixAutoUpdate = false; reticle.visible = false;

  const spin = new THREE.Group();
  const holder = new THREE.Group(); holder.add(spin);
  holder.matrixAutoUpdate = false; holder.visible = false;
  let ready = false;
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xffffff, 0x8a7f70, 2.2));
  const sun = new THREE.DirectionalLight(0xffffff, 1.6); sun.position.set(1, 3, 2); scene.add(sun);
  scene.add(holder, reticle);
  const camera = new THREE.PerspectiveCamera();

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(window.devicePixelRatio); renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.xr.enabled = true; renderer.xr.setReferenceSpaceType("local");
  renderer.domElement.style.display = "none";
  document.body.appendChild(renderer.domElement);

  const session = await navigator.xr.requestSession("immersive-ar", {
    requiredFeatures: ["hit-test"],
    optionalFeatures: ["anchors", "dom-overlay", "local-floor"],
    domOverlay: { root }
  });
  root.hidden = false;
  await renderer.xr.setSession(session);
  const refSpace = renderer.xr.getReferenceSpace();
  const viewer = await session.requestReferenceSpace("viewer");
  const hitSource = await session.requestHitTestSource({ space: viewer });

  let lastHit = null, anchor = null, placed = false, fixedPose = null;
  renderer.setAnimationLoop((t, frame) => {
    if (!frame) return;
    if (!placed) {
      const hits = frame.getHitTestResults(hitSource);
      if (hits.length) {
        lastHit = hits[0]; const pose = lastHit.getPose(refSpace);
        reticle.visible = true; reticle.matrix.fromArray(pose.transform.matrix);
      } else { reticle.visible = false; lastHit = null; }
    } else if (anchor && frame.trackedAnchors && frame.trackedAnchors.has(anchor)) {
      const pose = frame.getPose(anchor.anchorSpace, refSpace);
      if (pose) holder.matrix.fromArray(pose.transform.matrix);
    }
    renderer.render(scene, camera);
  });
  // load the model while the camera is already running
  status("მოდელი იტვირთება…");
  let gltf;
  try { gltf = await new GLTFLoader().loadAsync(url); }
  catch (e) { renderer.setAnimationLoop(null); try { await session.end(); } catch (x) {} renderer.dispose(); renderer.domElement.remove(); root.hidden = true; throw new Error("მოდელის ფაილი ვერ ჩაიტვირთა"); }
  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
  model.position.set(-centre.x, -box.min.y, -centre.z);   // origin at the floor, under the middle

  spin.add(model);

  // soft contact shadow so the model sits on the floor
  const sc = document.createElement("canvas"); sc.width = sc.height = 128;
  const g = sc.getContext("2d"), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, "rgba(0,0,0,.45)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(0, 0, 128, 128);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(sc), transparent: true, depthWrite: false }));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = .002; shadow.scale.set(size.x * 1.25, size.z * 1.25, 1);
  spin.add(shadow);

  ready = true;
  status("ნელა ამოძრავეთ ტელეფონი იატაკზე. როცა თეთრი წრე გამოჩნდება, შეეხეთ ეკრანს.");

  const place = async () => {
    if (placed || !lastHit || !ready) return;
    placed = true; reticle.visible = false; holder.visible = true;
    fixedPose = lastHit.getPose(refSpace).transform.matrix.slice();
    holder.matrix.fromArray(fixedPose);
    if (lastHit.createAnchor) {
      try { anchor = await lastHit.createAnchor(); } catch (e) { anchor = null; }
    }
    status(anchor ? "დამაგრებულია. ერთი თითით მოატრიალეთ, ორი თითით გაადიდეთ. შემოუარეთ გარშემო."
                  : "დადგმულია. ერთი თითით მოატრიალეთ, ორი თითით გაადიდეთ.");
    ui.placed(true);
  };
  const reset = () => {
    if (anchor && anchor.delete) try { anchor.delete(); } catch (e) {}
    anchor = null; placed = false; holder.visible = false; ui.placed(false);
    status("აირჩიეთ ახალი ადგილი და შეეხეთ ეკრანს.");
  };
  session.addEventListener("select", place);

  // gestures on the overlay: one finger turns, two fingers resize
  const pts = new Map(); let g0 = null;
  const pinch = () => { const [a, b] = [...pts.values()]; return Math.hypot(a.x - b.x, a.y - b.y); };
  const down = e => { if (e.target.closest("button")) return; pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); g0 = pts.size === 2 ? { d: pinch(), s: spin.scale.x } : null; };
  const move = e => {
    const p = pts.get(e.pointerId); if (!p || !placed) { if (p) pts.set(e.pointerId, { x: e.clientX, y: e.clientY }); return; }
    if (pts.size === 1) spin.rotation.y += (e.clientX - p.x) * .012;
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pts.size === 2 && g0) { const s = Math.max(.3, Math.min(2.5, g0.s * pinch() / g0.d)); spin.scale.setScalar(s); }
  };
  const up = e => { pts.delete(e.pointerId); g0 = null; };
  root.addEventListener("pointerdown", down); root.addEventListener("pointermove", move);
  root.addEventListener("pointerup", up); root.addEventListener("pointercancel", up);
  root.querySelectorAll("button").forEach(b => b.addEventListener("beforexrselect", e => e.preventDefault()));

  const end = () => { try { session.end(); } catch (e) {} };
  ui.bind({ reset, end, scale: s => spin.scale.setScalar(s) });

  session.addEventListener("end", () => {
    renderer.setAnimationLoop(null); hitSource.cancel && hitSource.cancel();
    renderer.dispose(); renderer.domElement.remove(); root.hidden = true;
    root.removeEventListener("pointerdown", down); root.removeEventListener("pointermove", move);
    root.removeEventListener("pointerup", up); root.removeEventListener("pointercancel", up);
    ui.onEnd();
  });


}
