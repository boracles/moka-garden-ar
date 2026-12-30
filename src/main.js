import './style.css';
import * as THREE from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {GLTFExporter} from 'three/addons/exporters/GLTFExporter.js';
import {softEnvironment} from './environment.js';
import {applyBrush,applyPose,bendableParts,clayPartLabels,createAvatar,extensionClip,palette,partReaction,reflectedBrush,resetPose,restoreBrushAttribute,rigPreview,setFinish,snapshotModel} from './avatar.js';
import {buildHumanoid,defaultMarkers,markerGroups} from './humanoid.js';
import {MotionCapture} from './motion.js';
import {PartRule,partActions} from './part-rules.js';
import {MarkerAR,classDate,exhibitionWork,markerCount,markerId,publishMarkerWork,registeredMarkerWork,saveMarkerWork,showMarker,workLabel} from './marker-ar.js';
import {clearClayFusion,hasClayFusion,joinClay,showClaySources} from './join-clay.js';
import {createGrab} from './grab-clay.js';

const ui=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const publicMode=params.has('view');
if (publicMode) document.body.classList.add('public-mode');
const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Seoul'}).format(new Date());
const initialDate=classDate(params.get('date'))??today;
for (const id of ['work-date','view-date','print-date']) ui(id).value=initialDate;
const intro = {
  make:'나를 나답게 하는 모습은 뭘까요? 내 특징과 성격을 몸의 모양에 담아 ‘또 다른 나’를 만들어 봐요.',
  move:'나다움이 드러나는 몸짓을 3초 동안 녹화해요. ‘또 다른 나’가 똑같이 따라 해요.',
  ability:'만든 몸의 어느 부분이 언제, 어떻게 움직일지 정해요.',
  place:'‘또 다른 나’가 어울리는 곳에 QR을 놓고, 아이패드로 비춰 AR로 띄워요.',
};
const labels={make:'형태 편집 중',move:'동작 미리 보기',ability:'기능 미리 보기',place:'또 다른 나'};
const avatar=createAvatar();
const scene=new THREE.Scene();
scene.add(avatar.model);
const rigOverlay=document.createElement('div');
rigOverlay.className='rig-markers';
rigOverlay.hidden=true;
rigOverlay.setAttribute('role','group');
rigOverlay.setAttribute('aria-label','캐릭터 위의 관절 마커');
const rigAxis=document.createElement('div');
rigAxis.className='rig-axis';
rigOverlay.append(rigAxis);
ui('viewport').parentElement.append(rigOverlay);
const rigMarkerButtons=new Map();
const camera=new THREE.OrthographicCamera(-2,2,1.75,-1.75,.1,25);
camera.position.set(2.15,1.86,6.7);
let renderer;
if (!publicMode) {
  try {
    renderer=new THREE.WebGLRenderer({alpha:true,antialias:true});
    renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,1.7));
    renderer.toneMapping=THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure=1.3;
    ui('viewport').append(renderer.domElement);
  } catch(error) {
    ui('graphics-error').hidden=false;
    console.error(error);
  }
}

const key=new THREE.DirectionalLight(0xfff4d4,3.1);
key.position.set(-3,6,4);
const rim=new THREE.DirectionalLight(0xe1fff0,2.05);
rim.position.set(3,4,-4);
scene.add(key,rim,new THREE.HemisphereLight(0xfff7f0,0x8fa3bd,2.12));
softEnvironment(scene,renderer);
const orbit=renderer ? new OrbitControls(camera,renderer.domElement) : null;
if (orbit) {
  orbit.target.set(0,1.28,0);
  orbit.enableDamping=true;
  orbit.enablePan=false;
  orbit.enableZoom=true;
  orbit.minZoom=.72;
  orbit.maxZoom=3.5;
  orbit.minPolarAngle=.51;
  orbit.maxPolarAngle=1.68;
  orbit.enabled=false;
  orbit.update();
  const viewport=ui('viewport');
  function resize() {
    const {clientWidth:w,clientHeight:h}=viewport;
    if (!w || !h) return;
    const halfHeight=Math.max(1.59,1.06*h/w);
    camera.left=-halfHeight*w/h;
    camera.right=halfHeight*w/h;
    camera.top=halfHeight;
    camera.bottom=-halfHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(w,h,false);
    if (!rigOverlay.hidden) frameModel(avatar.model,true);
  }
  new ResizeObserver(resize).observe(viewport);
  resize();
}

let step='make';
let riggedAvatar=null;
let rigMarkers=null;
let selectedMarker='chin';
const displayAvatar=()=>step==='make'?avatar:(riggedAvatar??avatar);
let tool='sculpt';
const paintColor=new THREE.Color(palette[1][1]);
let motionClip=null;
const clayClips=new Map();
let clayRecording=null;
let mixer=null;
let playingClay=false;
let previewRule=null;
let audioContext;
let cameraRequest=0;
let openingCamera=false;
let brush=null;
let stamping=null;
let transientOrbit=null;
let example=null;
let showingExample=false;
const clayFusionJobs=new WeakMap();
const undoStack=[];
let registration=null;
let registering=false;
let workRevision=0;
const motion=new MotionCapture(ui('motion-video'),avatar,{
  status:message=>{ui('motion-status').textContent=message;},
  tracking:visible=>{
    updateMotionButtons();
    if (!motion.recording) ui('motion-status').textContent=visible
      ? '몸짓이 보여요. 준비됐으면 3초 녹화를 눌러요.'
      : '머리부터 발끝까지 화면 안에 보이게 서 주세요.';
  },
  error:message=>{
    ui('motion-status').textContent=message;
    if (!motion.active) closeCamera();
    updateMotionButtons();
  },
  complete:clip=>{
    invalidateRegistration();
    motionClip=clip;
    closeCamera();
    preview(clip);
    ui('motion-status').textContent='동작을 저장했어요. 기능 붙이기에서 속도를 바꿀 수 있어요.';
    updateMotionButtons();
    updateAbilities();
  },
});
const ar=new MarkerAR(ui('ar-video'),ui('ar-canvas'),message=>{ui('ar-status').textContent=message;},updateARAbilities);

function closeCamera() {
  cameraRequest++;
  openingCamera=false;
  motion.stop();
  resetPose(displayAvatar());
  ui('camera-tile').hidden=true;
  updateMotionButtons();
}

function updateMotionButtons() {
  const joining=Boolean(clayFusionJobs.get(displayAvatar().model)?.pending);
  ui('open-camera').disabled=!riggedAvatar || joining || openingCamera || Boolean(motion.recording);
  ui('open-camera').textContent=motion.active ? '앞 카메라 끄기' : '앞 카메라 켜기';
  ui('record').disabled=!motion.active || !motion.seesPose || Boolean(motion.recording);
  ui('replay').disabled=!motionClip || openingCamera || Boolean(motion.recording);
  ui('download').disabled=!riggedAvatar || joining || openingCamera || motion.active;
  ui('rig-edit').disabled=openingCamera || Boolean(motion.recording);
  ui('start-ar').disabled=!renderer||!registration;
  ui('view-garden').disabled=!renderer;
}

function stopPreview() {
  mixer?.stopAllAction();
  mixer=null;
  playingClay=false;
  resetPose(displayAvatar());
  const pose=document.getElementById('pose');
  if (pose) pose.value='rest';
}

function preview(clip,speed=1,isClay=false) {
  stopPreview();
  playingClay=isClay;
  mixer=new THREE.AnimationMixer(displayAvatar().model);
  const action=mixer.clipAction(clip);
  action.setLoop(THREE.LoopOnce,1);
  action.timeScale=speed;
  mixer.addEventListener('finished',stopPreview);
  action.play();
}

function frameModel(model,front=false,rear=false) {
  if (!orbit) return;
  const bounds=new THREE.Box3();
  for (const item of [].concat(model)) {
    item.updateMatrixWorld(true);
    bounds.expandByObject(item,!!item.userData.studioBody);
  }
  if (bounds.isEmpty()) return;
  const center=bounds.getCenter(new THREE.Vector3());
  const size=bounds.getSize(new THREE.Vector3());
  orbit.target.copy(center);
  camera.position.copy(center).add(front?new THREE.Vector3(0,0,6.8):new THREE.Vector3(1.55,.62,rear?-6.8:6.8));
  camera.zoom=Math.min(2.06,(camera.top-camera.bottom)/Math.max(size.y*1.28,1),
    (camera.right-camera.left)/Math.max(size.x*1.36,1));
  camera.updateProjectionMatrix();
  camera.lookAt(center);
  orbit.update();
  camera.updateMatrixWorld();
}

function refreshEditor() {
  ui('undo').disabled=showingExample||!undoStack.length;
  ui('body-form').disabled=showingExample||avatar.parts.size>0||avatar.decorations.length>0;
  for(const id of ['body-arm-length','body-leg-length','body-head-size','body-width'])if(ui(id))ui(id).disabled=ui('body-form').disabled;
  ui('rig-preview').disabled=!avatar.bodyMesh;
  ui('extension-place-setting').hidden=!avatar.parts.has('extension');
  for (const button of document.querySelectorAll('[data-part]')) {
    button.disabled=avatar.parts.has(button.dataset.part);
  }
  if (step==='make') ui('stage-label').textContent=showingExample?'완성 예시':'내 점토 인형';
}

const partShapeControls={
  headShape:['head-shape','head-size'],
  ears:['ear-shape','ear-size'],hands:['hand-shape','hand-size'],
  feet:['foot-shape','foot-size'],tail:['tail-size'],nose:['nose-size'],
};

function partShape(part) {
  const controls=partShapeControls[part];
  if (!controls) return undefined;
  const size=ui(controls.at(-1)).value;
  return controls.length>1?ui(controls[0]).value+'@'+size:'clay@'+size;
}

function addClayPart(part) {
  stopPreview();
  if (!avatar.addPart(part,{shape:partShape(part)})) return;
  rememberEdit({part});
  if (riggedAvatar) setRiggedAvatar(buildHumanoid(avatar,rigMarkers));
  updateClayFusion(avatar.model);
  frameModel(displayAvatar().model,false,part==='tail');
}

function updateClayFusion(model) {
  const request={pending:true};
  clayFusionJobs.set(model,request);
  clearClayFusion(model);
  const status=ui('clay-fusion-status');
  status.hidden=avatar.parts.size===0;
  status.textContent='점토를 부드럽게 잇는 중이에요.';
  updateMotionButtons();
  const isCurrent=()=>clayFusionJobs.get(model)===request;
  request.ready=joinClay(model,isCurrent).then(()=>{
    if (isCurrent() && model===displayAvatar().model) status.hidden=true;
  }).catch(error=>{
    if (!isCurrent()) return;
    if (model===displayAvatar().model) status.textContent='점토를 잇지 못했어요. 빚기를 계속할 수 있어요.';
    console.error(error);
  }).finally(()=>{
    request.pending=false;
    if (isCurrent()) updateMotionButtons();
  });
}

function waitForClayFusion() {
  return clayFusionJobs.get(displayAvatar().model)?.ready;
}

function displayRig() {
  const active=step==='move';
  const ready=Boolean(avatar.bodyMesh && renderer);
  const placing=active && ready && !riggedAvatar && Boolean(renderer);
  ui('body-rig').hidden=Boolean(riggedAvatar);
  ui('rig-motion').hidden=!riggedAvatar;
  ui('rig-controls').hidden=!ready || !renderer;
  ui('rig-help').hidden=ready;
  ui('rig-back').hidden=ready;
  rigOverlay.hidden=!placing;
  ui('workspace').classList.toggle('rig-mode',active && !riggedAvatar);
  if (orbit && active) orbit.enabled=Boolean(riggedAvatar);
}

function setRiggedAvatar(next) {
  stopPreview();
  const previous=riggedAvatar;
  const previousModel=displayAvatar().model;
  riggedAvatar=next;
  motion.avatar=displayAvatar();
  if (previousModel!==displayAvatar().model) {
    scene.remove(previousModel);
    scene.add(displayAvatar().model);
  }
  if (previous) {
    clayFusionJobs.delete(previous.model);
    previous.dispose();
  }
  if (next) updateClayFusion(next.model);
  displayRig();
  frameModel(displayAvatar().model);
  updateMotionButtons();
}

function selectMarker(id) {
  selectedMarker=id;
  for (const button of ui('rig-marker-list').children) {
    button.setAttribute('aria-pressed',String(button.dataset.marker===id));
  }
  for (const button of rigMarkerButtons.values()) {
    button.setAttribute('aria-pressed',String(button.dataset.group===id));
  }
}

function updateRigMarkers() {
  if (rigOverlay.hidden) return;
  const project=point=>point.clone().project(camera);
  const axis=project(new THREE.Vector3(0,orbit.target.y,0));
  rigAxis.style.left=(axis.x*.5+.5)*100+'%';
  rigAxis.hidden=!ui('rig-symmetry').checked;
  for (const [name,button] of rigMarkerButtons) {
    const point=project(rigMarkers[name]);
    button.style.left=(point.x*.5+.5)*100+'%';
    button.style.top=(.5-point.y*.5)*100+'%';
  }
}

function startRigPlacement() {
  displayRig();
  if (rigOverlay.hidden) return;
  rigMarkers??=defaultMarkers(avatar);
  frameModel(avatar.model,true);
  selectMarker(selectedMarker);
  updateRigMarkers();
}

function moveRigMarker(name,event) {
  const bounds=rigOverlay.getBoundingClientRect();
  const x=THREE.MathUtils.clamp((event.clientX-bounds.left)/bounds.width,0,1);
  const y=THREE.MathUtils.clamp((event.clientY-bounds.top)/bounds.height,0,1);
  const point=new THREE.Vector3(x*2-1,1-y*2,0).unproject(camera);
  const marker=rigMarkers[name];
  marker.set(point.x,point.y,marker.z);
  const side=name.at(-1);
  if (ui('rig-symmetry').checked) {
    if (side==='L' || side==='R') {
      const other=rigMarkers[name.slice(0,-1)+(side==='L'?'R':'L')];
      other.x=-marker.x;
      other.y=marker.y;
    } else {
      marker.x=0;
    }
  }
  ui('rig-status').textContent='';
  updateRigMarkers();
}

for (const {id,label,color,points} of markerGroups) {
  const control=document.createElement('button');
  control.type='button';
  control.dataset.marker=id;
  control.textContent=label;
  control.style.setProperty('--marker-color',color);
  control.addEventListener('click',()=>selectMarker(id));
  ui('rig-marker-list').append(control);
  for (const name of points) {
    const marker=document.createElement('button');
    marker.type='button';
    marker.className='rig-marker';
    marker.dataset.group=id;
    const side=name.endsWith('L')?'캐릭터 왼쪽 ':name.endsWith('R')?'캐릭터 오른쪽 ':'';
    marker.setAttribute('aria-label',side+label);
    marker.style.setProperty('--marker-color',color);
    marker.addEventListener('pointerdown',event=>{
      if (event.button!==0) return;
      selectMarker(id);
      marker.setPointerCapture(event.pointerId);
    });
    marker.addEventListener('pointermove',event=>{
      if (marker.hasPointerCapture(event.pointerId)) moveRigMarker(name,event);
    });
    marker.addEventListener('keydown',event=>{
      const offset={ArrowLeft:[-5,0],ArrowRight:[5,0],ArrowUp:[0,-5],ArrowDown:[0,5]}[event.key];
      if (!offset) return;
      event.preventDefault();
      selectMarker(id);
      const bounds=marker.getBoundingClientRect();
      moveRigMarker(name,{clientX:bounds.x+bounds.width/2+offset[0],clientY:bounds.y+bounds.height/2+offset[1]});
    });
    rigMarkerButtons.set(name,marker);
    rigOverlay.append(marker);
  }
}

rigOverlay.addEventListener('pointerdown',event=>{
  if (event.target!==rigOverlay || event.button!==0) return;
  const group=markerGroups.find(group=>group.id===selectedMarker);
  const rect=rigOverlay.getBoundingClientRect();
  const axis=rect.left+rect.width*(new THREE.Vector3(0,orbit.target.y,0).project(camera).x*.5+.5);
  const name=group.points.length===1?group.points[0]:group.points[event.clientX>=axis?0:1];
  moveRigMarker(name,event);
});

ui('rig-reset').addEventListener('click',()=>{
  rigMarkers=defaultMarkers(avatar);
  ui('rig-status').textContent='';
  updateRigMarkers();
});

ui('rig-symmetry').addEventListener('change',event=>{
  if (!event.target.checked) return;
  rigMarkers.chin.x=0;
  rigMarkers.groin.x=0;
  for (const {points} of markerGroups.filter(group=>group.points.length===2)) {
    const [left,right]=points.map(name=>rigMarkers[name]);
    right.x=-left.x;
    right.y=left.y;
  }
  updateRigMarkers();
});

ui('rig-apply').addEventListener('click',()=>{
  try {
    setRiggedAvatar(buildHumanoid(avatar,rigMarkers));
    invalidateRegistration();
    ui('motion-status').textContent='뼈대가 연결됐어요. 앞 카메라를 켜서 함께 움직여 봐요.';
    waitForClayFusion()?.then(()=>{
      if (step==='move' && riggedAvatar && !ui('open-camera').disabled) ui('open-camera').focus();
    });
  } catch(error) {
    ui('rig-status').textContent=error.message;
  }
});

ui('rig-edit').addEventListener('click',()=>{
  invalidateRegistration();
  closeCamera();
  motionClip=null;
  setRiggedAvatar(null);
  updateAbilities();
  startRigPlacement();
  ui('rig-apply').focus();
});

function invalidateBodyRig() {
  rigMarkers=null;
  ui('rig-status').textContent='';
  if (!riggedAvatar && !motionClip) return;
  motionClip=null;
  setRiggedAvatar(null);
  updateAbilities();
}

function selectedRule() {
  const trigger=ui('rule-trigger').value;
  const part=ui('rule-part').value;
  const action=ui('rule-action').value;
  if (!part || !action || trigger==='none') return null;
  return {
    trigger,part,action,
    size:Number(ui('rule-size').value)/5,
    count:Number(ui('rule-count').value),
    clip:action==='recorded'?clayClips.get(part):null,
  };
}

function clearReactionPreview() {
  previewRule?.stop();
  previewRule=null;
  for (const part of bendableParts) partReaction(displayAvatar().model,part)(0);
}

function setChoices(select,choices,placeholder) {
  const selected=select.value;
  select.replaceChildren(new Option(placeholder,''),...choices.map(([value,label])=>new Option(label,value)));
  if (choices.some(([value])=>value===selected)) select.value=selected;
}

function updateRuleOptions() {
  const parts=Object.entries(clayPartLabels).filter(([part])=>{
    if (part==='hands') return Boolean(riggedAvatar);
    if (part==='feet') return Boolean(riggedAvatar) && avatar.parts.has('feet');
    return avatar.parts.has(part);
  });
  parts.push(['head','머리']);
  setChoices(ui('rule-part'),parts,'선택하기');
  const part=ui('rule-part').value;
  const bendable=bendableParts.includes(part);
  const clayClip=clayClips.get(part);
  const actions=(partActions[part]??[]).filter(([value])=>value!=='recorded'||clayClip);
  setChoices(ui('rule-action'),actions,'선택하기');
  const isRecording=Boolean(clayRecording);
  ui('rule-options').hidden=!selectedRule();
  ui('rule-size-options').hidden=ui('rule-action').value==='recorded';
  ui('extension-settings').hidden=!bendable;
  if (bendable) ui('clay-recording-title').textContent=clayPartLabels[part]+' 움직임 직접 녹화하기';
  ui('rule-trigger').disabled=isRecording;
  ui('rule-part').disabled=isRecording;
  ui('rule-action').disabled=!part||isRecording;
  ui('rule-preview').disabled=isRecording;
  ui('record-clay').disabled=isRecording;
  ui('replay-clay').disabled=!clayClip||isRecording;
  ui('download-clay').disabled=!clayClip||isRecording;
}

function updateAbilities() {
  updateRuleOptions();
  ui('movement-help').hidden=Boolean(motionClip);
  ui('movement-options').hidden=!motionClip;
  displayRig();
}

function updateARAbilities(visible,settings) {
  ui('ar-abilities').hidden=!visible || !settings?.sound;
  ui('sound-ar').dataset.pitch=settings?.sound??'';
}

function tryRule() {
  const rule=selectedRule();
  if (!rule || clayRecording) return;
  stopPreview();
  clearReactionPreview();
  previewRule=new PartRule(displayAvatar().model,rule);
  previewRule.trigger();
  ui('ability-status').hidden=false;
  ui('ability-status').textContent=rule.trigger==='tap'
    ? 'AR에서 캐릭터를 터치하면 이 동작을 해요.'
    : 'QR에서 나타날 때 이 동작을 해요.';
}

async function playCreatureSound(status,setting=Number(ui('sound-pitch').value)) {
  try {
    audioContext??=new AudioContext();
    if (audioContext.state!=='running') await audioContext.resume();
    const now=audioContext.currentTime;
    const oscillator=audioContext.createOscillator();
    const volume=audioContext.createGain();
    const pitch=165*2**((setting-1)/3);
    oscillator.type='triangle';
    oscillator.frequency.setValueAtTime(pitch,now);
    oscillator.frequency.exponentialRampToValueAtTime(pitch*1.35,now+.11);
    oscillator.frequency.exponentialRampToValueAtTime(pitch*.83,now+.35);
    volume.gain.setValueAtTime(.001,now);
    volume.gain.exponentialRampToValueAtTime(.12,now+.04);
    volume.gain.exponentialRampToValueAtTime(.001,now+.36);
    oscillator.connect(volume).connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now+.37);
    oscillator.onended=()=>{oscillator.disconnect();volume.disconnect();};
  } catch(error) {
    const message='소리를 재생하지 못했어요. 기기의 소리 설정을 확인해 주세요.';
    status.textContent=message;
    status.hidden=false;
    console.error(error);
  }
}

function setExample(visible) {
  if (showingExample===visible) return;
  stopPreview();
  showingExample=visible;
  const toggle=ui('show-example');
  toggle.setAttribute('aria-pressed',String(visible));
  toggle.textContent=visible?'작업판으로 돌아가기':'예시 보기';
  ui('sculpt-options').hidden=visible;
  ui('example-info').hidden=!visible;
  ui('brush-cursor').hidden=true;
  ui('mirror-cursor').hidden=true;
  for (const button of document.querySelectorAll('[data-tool]')) button.disabled=visible;
  if (visible) {
    example??=createAvatar({example:true});
    scene.remove(avatar.model);
    scene.add(example.model);
  } else {
    scene.remove(example.model);
    scene.add(avatar.model);
  }
  if (orbit) orbit.enabled=visible;
  ui('viewport').classList.toggle('orbit-mode',visible);
  refreshEditor();
  frameModel(visible?example.model:avatar.model);
}

function setStep(value) {
  if (!intro[value] || step===value) return;
  if (showingExample) setExample(false);
  if (step==='move') closeCamera();
  if (clayRecording) {
    clayRecording=null;
    ui('clay-recording-status').textContent='녹화를 멈췄어요. 다시 녹화할 수 있어요.';
  }
  stopPreview();
  clearReactionPreview();
  const previousModel=displayAvatar().model;
  step=value;
  const nextModel=displayAvatar().model;
  if (previousModel!==nextModel) {
    scene.remove(previousModel);
    scene.add(nextModel);
  }
  motion.avatar=displayAvatar();
  ui('clay-fusion-status').hidden=!clayFusionJobs.get(nextModel)?.pending;
  frameModel(nextModel);
  for (const [id] of Object.entries(intro)) {
    ui('panel-'+id).hidden=id!==value;
    const item=document.querySelector('.steps [data-step="'+id+'"]');
    if (id===value) item.setAttribute('aria-current','step');
    else item.removeAttribute('aria-current');
  }
  ui('intro-copy').textContent=intro[value];
  ui('stage-label').textContent=labels[value];
  ui('stage-hint').hidden=value!=='make';
  ui('brush-rail').hidden=value!=='make';
  ui('stage-toolbar').hidden=value!=='make';
  ui('brush-cursor').hidden=true;
  ui('mirror-cursor').hidden=true;
  ui('workspace').classList.toggle('sculpt-mode',value==='make');
  ui('workspace').classList.toggle('ability-mode',value==='ability');
  if (orbit) orbit.enabled=step!=='make';
  ui('viewport').classList.toggle('orbit-mode',value!=='make');
  if (step==='place') {
    updateMarkerNumber();
  }
  if (step==='move') startRigPlacement();
  ui('ability-status').hidden=true;
  refreshEditor();
  updateMotionButtons();
  updateAbilities();
}

for (const button of document.querySelectorAll('[data-step]')) {
  button.addEventListener('click',()=>setStep(button.dataset.step));
}

function updateBrushHint() {
  const hints={
    sculpt:ui('sculpt-direction-in').checked?'표면을 문질러 오목하게':'표면을 문질러 볼록하게',
    grab:'점토를 잡고 끄는 방향으로 늘리기',
    smooth:'표면을 문질러 매끈하게',
    paint:'표면에 선택한 색 칠하기',
    fill:'누른 부분을 통째로 칠하기',
    blend:'문질러 색을 번지게 하기',
    decor:'누른 곳에 장식 붙이기 · 끌면 이어서 붙어요',
    face:ui('face-shape').value==='face-raised'?'원하는 얼굴 형태를 볼록하게 빚기':'점토에 원하는 얼굴 형태 직접 새기기',
    tint:'누른 곳부터 색이 스며들게',
  };
  ui('stage-hint').textContent=hints[tool]+(navigator.maxTouchPoints>0?' · 두 손가락으로 확대·축소·이동':' · 빈 곳은 끌어서 돌리기');
}

function selectTool(value) {
  tool=value;
  stopPreview();
  ui('brush-shape').hidden=tool!=='sculpt';
  ui('decor-options').hidden=tool!=='decor';
  ui('face-options').hidden=tool!=='face';
  updateBrushHint();
  ui('brush-cursor').hidden=true;
  ui('mirror-cursor').hidden=true;
  for (const item of document.querySelectorAll('[data-tool]')) {
    item.setAttribute('aria-pressed',String(item.dataset.tool===tool));
  }
}

function rememberEdit(edit) {
  invalidateRegistration();
  undoStack.push(edit);
  if (undoStack.length>25) undoStack.shift();
  refreshEditor();
}

for (const button of document.querySelectorAll('[data-tool]')) {
  button.addEventListener('click',()=>selectTool(button.dataset.tool));
}
ui('brush-shape').addEventListener('change',updateBrushHint);

// Sculptural body shapes preserve the original mesh topology. Choose a base before adding parts.
let bodyFormBase=avatar.bodyMesh.geometry.getAttribute('position').array.slice();
const smoothForm=(v,a,b)=>{const t=Math.max(0,Math.min(1,(v-a)/(b-a)));return t*t*(3-2*t)};


// A monotonic volume warp: the five branches of the starfish and their skinning
// remain in the same vertex order, with no re-tessellation or crossing surfaces.
function mokaRoundedShape(form,base){
 const out=base.slice();if(form==='default'||!form)return out;
 const bell=(v,c,w)=>Math.exp(-Math.pow((v-c)/w,2));
 for(let i=0;i<base.length;i+=3){
  const x=base[i],y=base[i+1],z=base[i+2],a=Math.abs(x),sign=Math.sign(x);
  const core=.38*Math.tanh(a/.38),limb=a-core,head=bell(y,1.91,.33),belly=bell(y,.98,.60);
  let body=1,arm=1,height=1,depth=1,shift=0,dy=0;
  if(form==='pebble'){body=1.48+.55*head+.18*belly;arm=.73;height=.90;depth=1.55+.35*belly;dy=-.13*Math.sin(Math.PI*Math.min(y/1.55,1));}
  if(form==='seed'){body=1.12+.65*head+.28*belly;arm=.88;height=1.03;depth=1.55+.28*head;shift=.11*Math.pow(y/2.18,4);}
  if(form==='tower'){body=.74+.25*head+.13*belly;arm=.91;height=1.14;depth=1.32;shift=.08*Math.sin(y*1.6);}
  if(form==='round'){body=1.65+.4*head+.46*belly;arm=.68;height=.86;depth=1.78+.4*belly;dy=-.15*Math.sin(Math.PI*Math.min(y/1.55,1));}
  if(form==='wavy'){body=1.25+.25*Math.sin(y*6.0)+.23*head;arm=.94;height=1.02;depth=1.58+.12*Math.cos(y*6);shift=.055*Math.sin(y*5);}
  if(form==='asym'){body=1.30+.30*Math.sin(y*3.8)+.25*head;arm=1.02;height=1.0;depth=1.50;shift=.17*Math.sin(y*2.6)*Math.min(1,y/.8);dy=.075*sign*Math.min(1,a/.6);}
  out[i]=sign*(core*body+limb*arm)+shift;
  out[i+1]=height*y+dy;
  out[i+2]=z*depth;
 }
 return out;
}

function mokaProportions(out,values=null){
 const val=id=>Number(values?.[id]??document.getElementById(id)?.value??100)/100;
 const arm=val('body-arm-length'),leg=val('body-leg-length'),head=val('body-head-size'),torso=val('body-width');
 for(let i=0;i<out.length;i+=3){
  const x=out[i],y=out[i+1],z=out[i+2],a=Math.abs(x),sign=Math.sign(x);
  const h=smoothForm(y,1.50,1.88),armMask=smoothForm(y,.92,1.35),core=.38*Math.tanh(a/.38);
  out[i]=sign*(a+core*(torso-1)*(1-h)+(a-core)*(arm-1)*armMask+ a*(head-1)*h);
  out[i+1]=y+(leg-1)*Math.min(y,.78)+(head-1)*Math.max(0,y-1.58);
  out[i+2]=z*(1+(torso-1)*.6*(1-h)+(head-1)*h);
 }
 return out;
}
function applyBodyForm(form){
 if(showingExample||step!=='make'||avatar.parts.size||avatar.decorations.length)return;
 const mesh=avatar.bodyMesh,old=mesh.geometry.getAttribute('position').array.slice(),next=mokaProportions(mokaRoundedShape(form,bodyFormBase));
 restoreBrushAttribute(mesh,'position',next);invalidateBodyRig();updateClayFusion(avatar.model);frameModel(avatar.model,true);rememberEdit({attribute:'position',changes:new Map([[mesh,old]])});
}
function applyBodyPattern(style){
 if(!style||showingExample||step!=='make')return;
 const mesh=avatar.bodyMesh,p=mesh.geometry.getAttribute('position'),colors=mesh.geometry.getAttribute('color'),old=colors.array.slice(),next=old.slice();
 const pal={ocean:['#153FA5','#16C8C1','#FF834C'],sunset:['#F8CA3E','#ED5B64','#823CAB'],confetti:['#FF60A9','#FFD641','#548BE0'],leaf:['#345E35','#91CE57','#D9B9F3'],patchwork:['#605AD9','#F49AC1','#56CDBC'],spots:['#234775','#F6CF55','#E9788B']}[style];
 const c=pal.map(v=>new THREE.Color(v)),mix=c[0].clone();
 for(let i=0;i<p.count;i++){
  const x=p.getX(i),y=p.getY(i),z=p.getZ(i),phase=Math.atan2(z,x),wave=Math.sin(y*8+phase*1.8+.7*Math.sin(x*7));
  let t=style==='sunset'?smoothForm(y,.0,2.3)*2:style==='leaf'?1+Math.sin(x*9+y*8)*Math.cos(z*8-y*3):style==='confetti'?1.0+wave:1+Math.sin(y*8+phase*2.5);
  if(style==='patchwork'){const side=x<0?.10:1.82;const arms=smoothForm(Math.abs(x),.37,.81)*smoothForm(y,1.14,1.43);const feet=1-smoothForm(y,.30,.87),head=smoothForm(y,1.50,1.88);t=(1-arms)*(1-feet)*(.74+1.10*head)+arms*side+feet*(x<0?1.9:.15)+.11*Math.sin(12*y+7*z);}
  if(style==='spots'){const cell=Math.sin(x*29+Math.sin(y*5))*Math.sin(y*26+Math.sin(z*7))*Math.cos(z*25+x*3);t=cell>.51?1.77:cell>.25?1.04:.12;}
  t=Math.max(0,Math.min(1.999,t));const j=Math.floor(t);mix.copy(c[j]).lerp(c[j+1],t-j);mix.toArray(next,i*3);
 }
 restoreBrushAttribute(mesh,'color',next);updateClayFusion(avatar.model);rememberEdit({attribute:'color',changes:new Map([[mesh,old]])});ui('body-pattern').value='';
}
function carveClayFeature(hits){
 const kind=ui('face-shape').value,size=Number(ui('face-size').value);
 const positions=new Map(),colors=new Map();
 for(const hit of hits){
  const mesh=hit.object,geo=mesh.geometry,ps=geo.getAttribute('position'),cs=geo.getAttribute('color');
  if(!ps||!cs||!hit.face)continue;
  const center=mesh.worldToLocal(hit.point.clone()),normal=hit.face.normal.clone().normalize();
  let right=new THREE.Vector3().crossVectors(new THREE.Vector3(0,1,0),normal);
  if(right.lengthSq()<.01)right.crossVectors(new THREE.Vector3(0,0,1),normal);
  right.normalize();const up=new THREE.Vector3().crossVectors(normal,right).normalize();
  const old=ps.array.slice(),col=cs.array.slice(),next=old.slice(),paint=col.slice(),d=new THREE.Vector3();
  const eye=kind==='face-round'||kind==='face-oval',width=(eye?.045:.125)*size,depth=(eye?.029:.039)*size,thick=.021*size;
  let count=0;
  for(let i=0;i<ps.count;i++){
   d.set(old[i*3],old[i*3+1],old[i*3+2]).sub(center);
   const u=d.dot(right),v=d.dot(up),w=d.dot(normal);
   if(Math.abs(u)>width+thick||Math.abs(v)>.16*size||Math.abs(w)>.12*size)continue;
   let weight;
   if(eye||kind==='face-o'){let rx=eye?width:width*.66,ry=kind==='face-oval'?width*1.48:kind==='face-o'?width*.78:width;let rr=Math.sqrt((u/rx)**2+(v/ry)**2);weight=1-smoothForm(rr,.25,1.0);}
   else {const bend=kind==='face-smile'?1:kind==='face-frown'?-1:0;const line=bend*.065*size*((u/width)**2-.5);weight=Math.exp(-Math.pow((v-line)/thick,2)*2)*(1-smoothForm(Math.abs(u),width*.72,width+thick));}
   weight*=1-smoothForm(Math.abs(w),.055*size,.11*size);
   if(weight<.035)continue;count++;
   for(let k=0;k<3;k++){next[i*3+k]-=normal.getComponent(k)*depth*weight;paint[i*3+k]*=1-(eye?.43:.31)*weight;}
  }
  if(!count)continue;
  if(!positions.has(mesh)){positions.set(mesh,old);colors.set(mesh,col);}
  restoreBrushAttribute(mesh,'position',next);restoreBrushAttribute(mesh,'color',paint);
 }
 if(!positions.size)return;
 invalidateBodyRig();updateClayFusion(avatar.model);rememberEdit({attribute:'position',changes:positions,extraColors:colors});
}
ui('body-form').addEventListener('change',()=>applyBodyForm(ui('body-form').value));
for(const id of ['body-arm-length','body-leg-length','body-head-size','body-width'])document.getElementById(id)?.addEventListener('change',()=>applyBodyForm(document.getElementById('body-form').value));
ui('body-pattern').addEventListener('change',()=>applyBodyPattern(ui('body-pattern').value));

ui('face-shape').addEventListener('change',updateBrushHint);
ui('finish').addEventListener('change',()=>{
  invalidateRegistration();
  const mode=ui('finish').value;setFinish(mode.startsWith('fur')?'velvet':mode==='glass'?'pearl':mode);const mat=avatar.bodyMesh.material;Object.assign(mat,mode==='glass'?{transmission:.58,thickness:.38,ior:1.38,roughness:.19,clearcoat:1,iridescence:.45}:{transmission:0,thickness:0,ior:1.5});mat.needsUpdate=true;
});

for (const [part,controls] of Object.entries(partShapeControls)) for (const control of controls) {
  ui(control).addEventListener('change',()=>{
    const replaced=avatar.parts.get(part);
    if (!replaced) return;
    stopPreview();
    invalidateRegistration();
    for(let i=undoStack.length-1;i>=0;i--){
      const edit=undoStack[i];
      if (!edit.changes) continue;
      for(const mesh of replaced) edit.changes.delete(mesh);
      if (!edit.changes.size) undoStack.splice(i,1);
    }
    avatar.removePart(part);
    avatar.addPart(part,{shape:partShape(part)});
    if (riggedAvatar) setRiggedAvatar(buildHumanoid(avatar,rigMarkers));
    updateClayFusion(avatar.model);
    frameModel(displayAvatar().model);
    refreshEditor();
  });
}
for (const button of document.querySelectorAll('[data-part]')) {
  button.addEventListener('click',()=>addClayPart(button.dataset.part));
}

ui('show-example').addEventListener('click',()=>setExample(!showingExample));

const customColor=ui('custom-color');
customColor.value=palette[1][1];
function choosePaint(color,button) {
  paintColor.set(color);
  if (tool!=='decor' && tool!=='tint') selectTool('paint');
  for (const item of ui('colors').children) item.setAttribute('aria-pressed',String(item===button));
}
customColor.addEventListener('input',()=>choosePaint(customColor.value));

for (const [name,color] of palette) {
  const button=document.createElement('button');
  button.type='button';
  button.className='color';
  button.title=name;
  button.style.setProperty('--swatch',color);
  button.setAttribute('aria-label',name);
  button.setAttribute('aria-pressed',String(color===palette[1][1]));
  button.addEventListener('click',()=>{
    customColor.value=color;
    choosePaint(color,button);
  });
  ui('colors').append(button);
}

if (renderer) {
  const canvas=renderer.domElement;
  const raycaster=new THREE.Raycaster();
  const cursor=ui('brush-cursor');
  const mirrorCursor=ui('mirror-cursor');
  const symmetry=ui('brush-symmetry');
  function radius() {
    const size=Number(ui('brush-size').value);
    if (tool==='face') return .085*Number(ui('face-size').value);
    if (tool==='decor') return .075*Number(ui('decor-size').value);
    if (tool==='tint') return tintReach();
    if (tool==='paint') return .045+(size-1)*.0255;
    return (.065+size*.021)*(tool==='grab'?1.7:1);
  }
  function tintReach() {
    return .25+Number(ui('brush-size').value)*.09;
  }
  // Colour soaks in from the pressed point and fades with distance, across every part and piece it reaches.
  function tintFrom(hits) {
    const reach=tintReach();
    const changes=new Map();
    const vertex=new THREE.Vector3();
    const color=new THREE.Color();
    avatar.model.updateMatrixWorld(true);
    for (const mesh of [...avatar.surfaces,...avatar.decorations]) {
      const colors=mesh.geometry.getAttribute('color');
      if (!colors) continue;
      const toLocal=mesh.matrixWorld.clone().invert();
      const scale=mesh.getWorldScale(new THREE.Vector3()).x;
      const centers=hits.map(({point})=>point.clone().applyMatrix4(toLocal));
      const positions=mesh.geometry.getAttribute('position');
      const next=colors.array.slice();
      let touched=false;
      for (let i=0;i<positions.count;i++) {
        vertex.fromBufferAttribute(positions,i);
        const distance=Math.min(...centers.map(center=>vertex.distanceTo(center)))*scale;
        if (distance>=reach) continue;
        const amount=1-THREE.MathUtils.smoothstep(distance,0,reach);
        color.fromArray(next,i*3).lerp(paintColor,amount*.96).toArray(next,i*3);
        touched=true;
      }
      if (!touched) continue;
      changes.set(mesh,colors.array.slice());
      restoreBrushAttribute(mesh,'color',next);
    }
    return changes;
  }
  function stampDecor(hits) {
    const face=tool==='face';
    const shape=ui(face?'face-shape':'decor-shape').value;
    const size=Number(ui(face?'face-size':'decor-size').value);
    const color=face?ui('face-color').value:paintColor;
    return hits.map(item=>avatar.addDecor(item,{shape,size,color})).filter(Boolean);
  }
  function pointRay(event) {
    const bounds=canvas.getBoundingClientRect();
    const p=new THREE.Vector2((event.clientX-bounds.left)/bounds.width*2-1,1-(event.clientY-bounds.top)/bounds.height*2);
    raycaster.setFromCamera(p,camera);
    return raycaster.ray;
  }
  function intersect(event) {
    pointRay(event);
    if (tool!=='decor' && tool!=='face' && tool!=='tint') return raycaster.intersectObjects(avatar.surfaces,false)[0];
    // Pieces can be stacked: a press on a piece lands on the surface that piece belongs to.
    const hit=raycaster.intersectObjects([...avatar.surfaces,...avatar.decorations],false)[0];
    const host=hit?.object.decorHost;
    return host?{object:host,point:hit.point,face:{normal:hit.face.normal.clone()},distance:hit.distance}:hit;
  }
  function brushHits(hit) {
    if (!hit) return [];
    const singleFace=tool==='face'&&['face-smile','face-o','face-flat','face-frown'].includes(ui('face-shape').value);
    const reflected=!singleFace&&(brush?.symmetry??symmetry.checked)?reflectedBrush(avatar,hit):null;
    return reflected&&(tool!=='face'||reflected.point.distanceToSquared(hit.point)>.0001)?[hit,reflected]:[hit];
  }
  function makeMark(hits,distance) {
    for (const {object:mesh} of hits) {
      if (!brush.changes.has(mesh)) {
        brush.changes.set(mesh,mesh.geometry.getAttribute(brush.attribute).array.slice());
      }
    }
    applyBrush(hits,brush.tool,brush.radius,distance,brush.color,brush.strength);
  }
  function positionCursors(hits) {
    const rect=canvas.getBoundingClientRect();
    const size=(brush?.radius??radius())*2*camera.zoom*rect.height/(camera.top-camera.bottom);
    for (const [index,indicator] of [cursor,mirrorCursor].entries()) {
      const hit=hits[index];
      indicator.hidden=!hit || (index===1 && hit.point.distanceToSquared(hits[0].point)<.000025);
      if (indicator.hidden) continue;
      const point=hit.point.clone().project(camera);
      indicator.style.left=(point.x+1)*rect.width/2+'px';
      indicator.style.top=(1-point.y)*rect.height/2+'px';
      indicator.style.width=indicator.style.height=size+'px';
    }
  }
  symmetry.addEventListener('change',()=>positionCursors([]));
  // Keep editor touch streams separate from OrbitControls, including the
  // last finger after a pinch. A tap commits on release, a drag after slop.
  const fingers=new Map();
  let pending=null, navigating=false, turning=false;
  canvas.style.touchAction='none';
  function pair() {
    const [a,b]=fingers.values();
    return {x:(a.clientX+b.clientX)/2,y:(a.clientY+b.clientY)/2,
      span:Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY)};
  }
  function navigate(from,to) {
    const rect=canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    // Preserve the world point beneath the moving midpoint at any view angle.
    const world=p=>new THREE.Vector3(2*(p.x-rect.left)/rect.width-1,
      1-2*(p.y-rect.top)/rect.height,0).unproject(camera);
    camera.updateMatrixWorld();
    const anchor=world(from);
    if (from.span>8 && to.span>8) {
      camera.zoom=THREE.MathUtils.clamp(camera.zoom*to.span/from.span,orbit.minZoom,orbit.maxZoom);
      camera.updateProjectionMatrix();
    }
    const offset=anchor.sub(world(to));
    camera.position.add(offset);
    orbit.target.add(offset);
    camera.updateMatrixWorld();
  }
  function editorTouch(e) {
    if (e.pointerType!=='touch') return;
    const id=e.pointerId, down=e.type==='pointerdown';
    const editing=step==='make'&&!showingExample;
    if (down ? !editing : !fingers.has(id)) return;
    e.stopImmediatePropagation();
    if (e.cancelable) e.preventDefault();
    if (down) {
      canvas.setPointerCapture(id);
      fingers.set(id,e);
      if (fingers.size===1) {
        pending=e;
        navigating=!!(brush||stamping||transientOrbit!==null);
      } else {
        pending=null;
        navigating=true;
        turning=false;
        const first=fingers.values().next().value;
        finishBrush(first);
        positionCursors([]);
        stopPreview();
      }
      return;
    }
    if (!editing) { pending=null; navigating=true; turning=false; }
    if (e.type==='pointermove') {
      const previous=fingers.get(id);
      const before=fingers.size===2 ? pair() : null;
      fingers.set(id,e);
      if (navigating) {
        if (editing && before) navigate(before,pair());
        return;
      }
      if (pending) {
        if (Math.hypot(e.clientX-pending.clientX,e.clientY-pending.clientY)<6) return;
        startStroke(pending);
        pending=null;
      }
      if (turning) {
        const speed=2*Math.PI/Math.max(1,canvas.clientHeight);
        const view=new THREE.Spherical().setFromVector3(camera.position.clone().sub(orbit.target));
        view.theta-=(e.clientX-previous.clientX)*speed;
        view.phi=THREE.MathUtils.clamp(view.phi-(e.clientY-previous.clientY)*speed,orbit.minPolarAngle,orbit.maxPolarAngle);
        camera.position.setFromSpherical(view).add(orbit.target);
        orbit.update();
      } else moveStroke(e);
      return;
    }
    fingers.delete(id);
    if (pending && !navigating && e.type==='pointerup') startStroke(pending);
    pending=null;
    finishBrush(e);
    if (!fingers.size) navigating=turning=false;
  }
  for (const type of ['pointerdown','pointermove','pointerup','pointercancel','lostpointercapture'])
    canvas.addEventListener(type,editorTouch,{capture:true,passive:false});
  canvas.addEventListener('pointerdown',startStroke,true);
  canvas.addEventListener('pointermove',moveStroke);
  function startStroke(event) {
    if (step!=='make'||showingExample||brush||stamping||transientOrbit!==null||event.button>0) return;
    stopPreview();
    const hit=intersect(event);
    if (!hit) {
      if (event.pointerType==='touch') { turning=true; positionCursors([]); return; }
      transientOrbit=event.pointerId;
      orbit.enabled=true;
      positionCursors([]);
      return;
    }
    if (tool==='fill') {
      const changes=new Map();
      for (const {object:mesh} of brushHits(hit)) {
        const colors=mesh.geometry.getAttribute('color');
        changes.set(mesh,colors.array.slice());
        const filled=colors.array.slice();
        for (let i=0;i<filled.length;i+=3) paintColor.toArray(filled,i);
        restoreBrushAttribute(mesh,'color',filled);
      }
      rememberEdit({attribute:'color',changes});
      updateClayFusion(avatar.model);
      return;
    }
    if (tool==='tint') {
      const changes=tintFrom(brushHits(hit));
      if (!changes.size) return;
      rememberEdit({attribute:'color',changes});
      updateClayFusion(avatar.model);
      return;
    }
    if (tool==='face' && !['face-free','face-raised'].includes(ui('face-shape').value)) {carveClayFeature(brushHits(hit));return;}
    if (tool==='decor') {
      const decor=stampDecor(brushHits(hit));
      if (!decor.length) return;
      if (event.pointerType!=='touch') canvas.setPointerCapture(event.pointerId);
      stamping={id:event.pointerId,decor,last:hit.point.clone(),gap:radius()*1.6,single:tool==='face'};
      return;
    }
    clayFusionJobs.delete(avatar.model);
    showClaySources(avatar.model,true);
    if (event.pointerType!=='touch') canvas.setPointerCapture(event.pointerId);
    brush={
      id:event.pointerId,x:event.clientX,y:event.clientY,changes:new Map(),
      tool:tool==='face'?(ui('face-shape').value==='face-raised'?'pull':'push'):tool==='sculpt'?ui('sculpt-direction-in').checked?'push':'pull':tool,
      attribute:tool==='paint'||tool==='blend'?'color':'position',
      symmetry:symmetry.checked,
      radius:radius(),
      color:paintColor.clone(),
      strength:.26+Number(ui('brush-strength').value)*.124,
    };
    const hits=brushHits(hit);
    positionCursors(hits);
    if (tool==='grab') {
      const normal=camera.getWorldDirection(new THREE.Vector3());
      const plane=new THREE.Plane().setFromNormalAndCoplanarPoint(normal,hit.point);
      const grab=createGrab(avatar,hits,brush.radius,brush.strength);
      brush.grab={plane,origin:hit.point.clone(),...grab};
      brush.changes=grab.changes;
      canvas.classList.add('grabbing-clay');
    }
    if (tool==='paint'||tool==='face') makeMark(hits,tool==='face'?9:1);
  }
  function moveStroke(event) {
    if (step!=='make'||showingExample||transientOrbit!==null) return;
    if (brush?.grab) {
      if (event.pointerId!==brush.id) return;
      if (Math.hypot(event.clientX-brush.x,event.clientY-brush.y)<2 && !brush.changes.size) return;
      const point=pointRay(event).intersectPlane(brush.grab.plane,new THREE.Vector3());
      if (point) brush.grab.move(point.sub(brush.grab.origin));
      positionCursors([]);
      return;
    }
    const hits=brushHits(intersect(event));
    positionCursors(hits);
    if (stamping && event.pointerId===stamping.id) {
      if (stamping.single || !hits.length || hits[0].point.distanceTo(stamping.last)<stamping.gap) return;
      stamping.last.copy(hits[0].point);
      stamping.decor.push(...stampDecor(hits));
      return;
    }
    if (event.pointerId!==brush?.id) return;
    const distance=Math.hypot(event.clientX-brush.x,event.clientY-brush.y);
    if (distance<(brush.tool==='paint'?2:4)) return;
    brush.x=event.clientX;
    brush.y=event.clientY;
    if (!hits.length) return;
    makeMark(hits,distance);
  }
  function finishBrush(event) {
    if (transientOrbit===event.pointerId) {
      transientOrbit=null;
      orbit.enabled=showingExample||step!=='make';
    }
    if (stamping && event.pointerId===stamping.id) {
      rememberEdit({decor:stamping.decor});
      stamping=null;
      if (riggedAvatar) setRiggedAvatar(buildHumanoid(avatar,rigMarkers));
      if (event.pointerType==='touch') positionCursors([]);
      return;
    }
    if (event.pointerId!==brush?.id) return;
    if (event.type==='pointerup' && brush.grab && brush.changes.size) {
      const point=pointRay(event).intersectPlane(brush.grab.plane,new THREE.Vector3());
      if (point) brush.grab.move(point.sub(brush.grab.origin));
    }
    brush.grab?.finish();
    canvas.classList.remove('grabbing-clay');
    const changed=brush.changes.size>0;
    if (changed) {
      rememberEdit({attribute:brush.attribute,changes:brush.changes});
      invalidateBodyRig();
    }
    if (changed || !hasClayFusion(avatar.model)) updateClayFusion(avatar.model);
    else showClaySources(avatar.model,false);
    brush=null;
    if (event.pointerType==='touch') positionCursors([]);
  }
  for (const name of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(name,finishBrush);
  canvas.addEventListener('pointerleave',()=>positionCursors([]));
}

ui('undo').addEventListener('click',()=>{
  const last=undoStack.pop();
  if (!last) return;
  invalidateRegistration();
  if (last.decor) {
    for (const mesh of last.decor) avatar.removeDecor(mesh);
    if (riggedAvatar) setRiggedAvatar(buildHumanoid(avatar,rigMarkers));
    refreshEditor();
    return;
  }
  if (last.part) {
    stopPreview();
    avatar.removePart(last.part);
    if (riggedAvatar) setRiggedAvatar(buildHumanoid(avatar,rigMarkers));
    clayClips.delete(last.part);
    updateAbilities();
    frameModel(avatar.model);
  } else {
    for (const [mesh,values] of last.changes) restoreBrushAttribute(mesh,last.attribute,values);
    if(last.extraColors) for(const [mesh,values] of last.extraColors) restoreBrushAttribute(mesh,'color',values);
    invalidateBodyRig();
  }
  updateClayFusion(avatar.model);
  refreshEditor();
});

ui('rig-preview').addEventListener('click',()=>preview(rigPreview(avatar)));
ui('open-camera').addEventListener('click',async()=>{
  if (motion.active) {
    closeCamera();
    ui('motion-status').textContent='앞 카메라를 껐어요.';
    return;
  }
  if (!renderer || !riggedAvatar) return;
  stopPreview();
  openingCamera=true;
  updateMotionButtons();
  const request=++cameraRequest;
  ui('camera-tile').hidden=false;
  ui('motion-status').textContent='카메라와 동작 추적을 준비하고 있어요.';
  try {
    const opened=await motion.open();
    if (!opened || request!==cameraRequest) return;
    if (!motion.seesPose) ui('motion-status').textContent='머리부터 발끝까지 화면 안에 보이게 서 주세요.';
  } catch(error) {
    if (request!==cameraRequest) return;
    ui('camera-tile').hidden=true;
    const denied=error.name==='NotAllowedError'||error.name==='PermissionDeniedError';
    ui('motion-status').textContent=denied
      ? '카메라 권한을 허용한 뒤 다시 눌러 주세요.'
      : '카메라나 동작 추적을 열지 못했어요. 인터넷 연결과 카메라 상태를 확인해 주세요.';
    console.error(error);
  } finally {
    if (request===cameraRequest) {
      openingCamera=false;
      updateMotionButtons();
    }
  }
});

ui('record').addEventListener('click',()=>{
  if (motion.record(performance.now())) updateMotionButtons();
});
ui('replay').addEventListener('click',()=>{
  if (!motionClip) return;
  closeCamera();
  preview(motionClip);
});
function gardenWork() {
  mokaFurSync(displayAvatar(),ui('finish').value,true);
  const model=snapshotModel(displayAvatar());
  const rule=selectedRule();
  const animations=[motionClip,...clayClips.values()].filter(Boolean);
  const settings={
    motion:motionClip?.name??null,
    speed:Number(ui('motion-speed').value),
    sound:ui('use-sound').checked?Number(ui('sound-pitch').value):null,
    finish:ui('finish').value,
  };
  if (rule) {
    const {clip,...blocks}=rule;
    settings.rule={...blocks,animation:clip?.name};
  }
  model.userData.gardenPlace=ui('place-note').value.trim();
  model.userData.gardenWork=settings;
  return {model,animations,settings};
}

async function downloadWork(status) {
  try {
    await waitForClayFusion();
    const {model,animations}=gardenWork();
    if (!riggedAvatar && !animations.length) return;
    const glb=await new GLTFExporter().parseAsync(model,{binary:true,animations});
    const file=new Blob([glb],{type:'model/gltf-binary'});
    const url=URL.createObjectURL(file);
    const link=document.createElement('a');
    link.href=url;
    link.download='moka-garden-creature.glb';
    link.click();
    setTimeout(()=>URL.revokeObjectURL(url),1500);
    status.textContent=animations.length?'동작이 담긴 3D 작품 파일을 저장했어요.':'뼈대가 담긴 3D 작품 파일을 저장했어요.';
  } catch(error) {
    status.textContent='작품 파일을 저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.';
    console.error(error);
  }
}
ui('download').addEventListener('click',()=>downloadWork(ui('motion-status')));
ui('download-clay').addEventListener('click',()=>downloadWork(ui('clay-recording-status')));

function clayBend() {
  return Number(ui('clay-bend').value)/100;
}

function sampleClay(now) {
  const frames=clayRecording.frames;
  const time=Math.min((now-clayRecording.start)/1000,3);
  if (time-frames.at(-1).time>=1/30 || time===3) frames.push({time,amount:clayBend()});
  if (time<3) return;
  const moved=frames.some(frame=>Math.abs(frame.amount-frames[0].amount)>.02);
  const {part}=clayRecording;
  if (moved) {
    clayClips.set(part,extensionClip(frames,part));
    invalidateRegistration();
  }
  clayRecording=null;
  ui('clay-recording-status').textContent=moved
    ? '구부리는 동작을 저장했어요.'
    : '녹화하는 동안 슬라이더를 움직여 주세요.';
  updateAbilities();
  updateMotionButtons();
}

ui('clay-bend').addEventListener('input',()=>{
  if (playingClay) stopPreview();
  clearReactionPreview();
});
ui('record-clay').addEventListener('click',()=>{
  const part=ui('rule-part').value;
  if (clayRecording || !bendableParts.includes(part)) return;
  stopPreview();
  clearReactionPreview();
  clayRecording={part,start:performance.now(),frames:[{time:0,amount:clayBend()}]};
  ui('clay-recording-status').textContent='녹화 중이에요. 슬라이더를 움직여요.';
  updateAbilities();
});
ui('replay-clay').addEventListener('click',()=>{
  clearReactionPreview();
  const clayClip=clayClips.get(ui('rule-part').value);
  if (clayClip) preview(clayClip,1,true);
});

for (const id of ['rule-trigger','rule-part','rule-action','rule-count']) {
  ui(id).addEventListener('change',()=>{
    if (id==='rule-part') {
      stopPreview();
      ui('clay-bend').value='0';
      ui('clay-recording-status').textContent=clayClips.has(ui(id).value)
        ? '저장한 동작이 있어요.' : '녹화를 누르고 슬라이더를 움직여요.';
    }
    clearReactionPreview();
    ui('ability-status').hidden=true;
    updateRuleOptions();
  });
}
ui('rule-preview').addEventListener('click',tryRule);
ui('extension-settings').addEventListener('toggle',()=>{
  if (!ui('extension-settings').open) clearReactionPreview();
});
ui('extension-place').addEventListener('change',event=>{
  invalidateRegistration();
  avatar.positionExtension(event.target.value);
  if (riggedAvatar) setRiggedAvatar(buildHumanoid(avatar,rigMarkers));
  updateClayFusion(avatar.model);
  frameModel(displayAvatar().model);
});
ui('use-sound').addEventListener('change',updateAbilities);
for (const id of ['rule-size','sound-pitch','motion-speed']) {
  ui(id).addEventListener('input',event=>{
    const value=event.target.value;
    ui(id+'-value').value=id==='motion-speed' ? value+'배' : value+' / 5';
  });
}

ui('sound-preview').addEventListener('click',()=>playCreatureSound(ui('ability-status')));
ui('movement-preview').addEventListener('click',()=>{
  clearReactionPreview();
  if (motionClip) preview(motionClip,Number(ui('motion-speed').value));
});

function updateMarkerNumber() {
  const input=ui('marker-number');
  const id=markerId(input.value);
  const date=classDate(ui('work-date').value);
  ui('save-marker-work').disabled=!id||!date||registering||Boolean(registration);
  updateMotionButtons();
  input.setAttribute('aria-invalid',String(Boolean(input.value && !id)));
  ui('marker-number-help').textContent=id&&date
    ? workLabel(date,id)+' QR에 연결해요.'
    : '01번부터 10번까지 입력할 수 있어요.';
  return id;
}

function invalidateRegistration() {
  workRevision++;
  if (!registration) return;
  URL.revokeObjectURL(registration.url);
  registration=null;
  ui('registered-marker').hidden=true;
  ui('registered-marker-image').replaceChildren();
  ui('download-marker-work').removeAttribute('href');
  ui('place-status').textContent='작품이 바뀌었어요. 다시 등록하고 QR을 테스트해 주세요.';
  updateMarkerNumber();
}

for (const id of ['marker-number','work-date','place-note','rule-trigger','rule-part','rule-action',
  'rule-count','rule-size','use-sound','sound-pitch','motion-speed']) {
  ui(id).addEventListener('input',()=>{
    invalidateRegistration();
    if (id==='marker-number'||id==='work-date') updateMarkerNumber();
  });
}
ui('marker-number').addEventListener('blur',event=>{
  const id=markerId(event.currentTarget.value);
  if (id) event.currentTarget.value=id.slice(-2);
});

const printDialog=ui('marker-print');
let printRequest=0;
async function renderPrintMarkers() {
  const request=++printRequest;
  const date=classDate(ui('print-date').value);
  const grid=ui('marker-print-grid');
  grid.replaceChildren();
  ui('print-markers').disabled=true;
  ui('marker-print-date').textContent=date??'';
  const status=ui('marker-print-status');
  status.hidden=false;
  if (!date) {
    status.textContent='수업 날짜를 선택해 주세요.';
    return;
  }
  const cards=Array.from({length:markerCount},(_,index)=>{
    const id=markerId(index+1);
    const number=id.slice(-2);
    const card=document.createElement('div');
    card.className='marker-print-card';
    const canvas=document.createElement('canvas');
    canvas.setAttribute('aria-label',number+'번 QR');
    const label=document.createElement('strong');
    label.textContent=number;
    card.append(canvas,label);
    return {id,card,canvas};
  });
  status.textContent='인쇄용 QR을 준비하고 있어요.';
  try {
    await Promise.all(cards.map(({id,canvas})=>showMarker(canvas,date,id)));
    if (request!==printRequest) return;
    grid.replaceChildren(...cards.map(({card})=>card));
    status.hidden=true;
    ui('print-markers').disabled=false;
  } catch {
    if (request!==printRequest) return;
    status.textContent='QR을 그리지 못했어요. 닫고 다시 열어 주세요.';
  }
}

function openMarkerPrint() {
  printDialog.showModal();
  renderPrintMarkers();
}

ui('open-marker-print').addEventListener('click',event=>{
  if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
  event.preventDefault();
  openMarkerPrint();
});
ui('print-markers').addEventListener('click',()=>window.print());
ui('close-marker-print').addEventListener('click',()=>printDialog.close());
ui('print-date').addEventListener('input',renderPrintMarkers);

ui('save-marker-work').addEventListener('click',async()=>{
  const id=markerId(ui('marker-number').value);
  const date=classDate(ui('work-date').value);
  if (!id || !date || registering || registration) return;
  const revision=workRevision;
  const status=ui('place-status');
  if (!motionClip || !selectedRule()) {
    status.textContent=!motionClip
      ? '동작 녹화에서 전신 동작을 녹화한 뒤 등록해 주세요.'
      : '기능 붙이기에서 언제, 어느 부위가, 어떻게 움직일지 선택한 뒤 등록해 주세요.';
    return;
  }
  registering=true;
  updateMarkerNumber();
  status.textContent='작품을 등록하고 있어요.';
  try {
    await waitForClayFusion();
    if (revision!==workRevision || step!=='place') return;
    const {model,animations}=gardenWork();
    model.userData.gardenMarker=id;
    model.userData.gardenDate=date;
    const canvas=document.createElement('canvas');
    const [glb]=await Promise.all([
      new GLTFExporter().parseAsync(model,{binary:true,animations}),
      showMarker(canvas,date,id),
    ]);
    if (revision!==workRevision || step!=='place') return;
    await saveMarkerWork(date,id,new Blob([glb],{type:'model/gltf-binary'}));
    const {file,work}=await registeredMarkerWork(date,id);
    if (revision!==workRevision || step!=='place') return;
    const url=URL.createObjectURL(file);
    registration={id,date,file,work,url,published:false};
    const label=workLabel(date,id);
    canvas.setAttribute('aria-label',label+' 작품 QR');
    ui('registered-marker-label').textContent=label+' 작품 QR';
    ui('registered-marker-image').replaceChildren(canvas);
    const download=ui('download-marker-work');
    download.href=url;
    download.download=date+'-'+id+'.glb';
    ui('registered-marker').hidden=false;
    ui('start-ar').textContent='QR 테스트하기';
    status.textContent='작품을 등록했어요. QR에서 전신 동작과 추가한 반응을 확인해 주세요.';
  } catch(error) {
    status.textContent='작품을 등록하지 못했어요. 다시 눌러 주세요.';
    console.error(error);
  } finally {
    registering=false;
    if (!registration && status.textContent==='작품을 등록하고 있어요.') status.textContent='작품을 다시 등록해 주세요.';
    updateMarkerNumber();
  }
});

let arReturnFocus=null;
async function openMarkerAR(work,id,date,{publicView=false,onTestProgress}={}) {
  arReturnFocus=document.activeElement;
  closeCamera();
  stopPreview();
  clearReactionPreview();
  ui('ar-overlay').hidden=false;
  ui('finish-ar-test').hidden=true;
  ui('ar-test-checks').hidden=true;
  ui('ar-publication-status').hidden=true;
  ui('ar-status').textContent='뒤 카메라를 준비하고 있어요.';
  ui('close-ar').focus();
  try {
    await ar.open({work,id,date,publicView,onTestProgress});
  } catch(error) {
    if (!ui('ar-overlay').hidden) ui('ar-status').textContent=error.message;
    console.error(error);
  }
}

ui('start-ar').addEventListener('click',()=>{
  const current=registration;
  if (!current || !renderer) return;
  const {id,date,work}=current;
  openMarkerAR({...work,model:snapshotModel({model:work.model,rest:{}})},id,date,{
    onTestProgress:({motion,rule})=>{
      if (current!==registration) return;
      ui('ar-test-checks').hidden=false;
      ui('ar-test-motion').textContent=motion?'✓ 녹화한 전신 동작 확인':'녹화한 전신 동작 재생 대기';
      ui('ar-test-rule').textContent=rule?'✓ 추가한 반응 확인'
        :work.settings.rule?.trigger==='tap'?'캐릭터를 터치해 반응 확인':'표식에서 나타날 때 반응 확인';
      if (!motion || !rule) return;
      ui('finish-ar-test').hidden=false;
      ui('finish-ar-test').textContent=current.published?'돌아가기':'작품 확정';
      if (!current.published) ui('place-status').textContent='QR 테스트를 마쳤어요. 작품을 확정하면 관객도 볼 수 있어요.';
      ui('start-ar').textContent='QR 다시 테스트하기';
    },
  });
});
ui('view-garden').addEventListener('click',()=>{
  if (renderer) ui('garden-date').showModal();
});
ui('close-garden-date').addEventListener('click',()=>ui('garden-date').close());
ui('garden-date-form').addEventListener('submit',event=>{
  event.preventDefault();
  const date=classDate(ui('view-date').value);
  if (!date) return;
  ui('garden-date').close();
  openMarkerAR(null,null,date);
});

async function openPublicViewer() {
  ui('public-viewer').hidden=false;
  ui('close-ar').textContent='카메라 닫기';
  const status=ui('public-viewer-status');
  const id=markerId(params.get('view'));
  const date=classDate(params.get('date'));
  if (!id || !date) {
    status.textContent='가든의 QR을 다시 찍어 주세요.';
    return;
  }
  status.textContent='작품을 찾고 있어요.';
  const work=await exhibitionWork(date,id).catch(()=>null);
  if (!work) {
    status.textContent='아직 이 QR에 공개된 작품이 없어요.';
    return;
  }
  if (work.model.userData.gardenDemo) ui('public-viewer-title').textContent='가든 테스트 작품';
  status.textContent='카메라를 켜고 같은 QR을 다시 비춰 주세요.';
  const button=ui('public-start');
  button.hidden=false;
  button.addEventListener('click',()=>openMarkerAR({
    ...work,model:snapshotModel({model:work.model,rest:{}}),
  },id,date,{publicView:true}));
}
ui('ar-work-file').addEventListener('change',async event=>{
  const file=event.target.files[0];
  event.target.value='';
  if (!file) return;
  try {
    await ar.loadFile(file);
  } catch(error) {
    ui('ar-status').textContent=error.message;
  }
});
ar.onFileNeeded=id=>{
  ui('ar-file-label').hidden=!id;
  ui('ar-work-file').hidden=!id;
  ui('ar-file-label').textContent=id?'작품 파일 열기 ('+id+'.glb)':'작품 파일 열기';
};
function closeAR() {
  if (ui('finish-ar-test').disabled) return;
  ar.stop();
  ui('ar-overlay').hidden=true;
  ui('finish-ar-test').hidden=true;
  arReturnFocus?.focus();
}
ui('close-ar').addEventListener('click',closeAR);
async function saveImage(blob,name) {
  const file=new File([blob],name,{type:'image/png'});
  try {
    if (navigator.canShare?.({files:[file]})) {
      await navigator.share({files:[file]});
      return true;
    }
  } catch(error) {
    if (error.name==='AbortError') return false;
  }
  const url=URL.createObjectURL(file);
  const link=document.createElement('a');
  link.href=url;
  link.download=file.name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
  return true;
}
// The character alone on a transparent background, sharp enough for slides and activity sheets.

/* Real, exportable plush fibers. Rebuild only when the sculpt or paint changes. */
const mokaFurCache=new WeakMap();
const mokaFurMaterial=new THREE.MeshStandardMaterial({vertexColors:true,roughness:1,metalness:0,side:THREE.DoubleSide});
function mokaFurSync(av,mode,force=false){
 const model=av?.model;if(!model)return;
 const enabled=mode==='fur'||mode==='furLong';
 let st=mokaFurCache.get(model);
 if(!enabled){if(st){st.hair.removeFromParent();st.hair.geometry.dispose();mokaFurCache.delete(model);}return;}
 let host=null,largest=0;
 model.traverse(o=>{if(o.isMesh&&o.visible&&!o.userData.mokaFur&&o.geometry?.attributes?.color&&o.geometry.attributes.normal&&o.geometry.attributes.position.count>largest){host=o;largest=o.geometry.attributes.position.count;}});
 if(!host)return;
 const g=host.geometry,p=g.attributes.position,n=g.attributes.normal,c=g.attributes.color,k=g.attributes.skinIndex,sw=g.attributes.skinWeight,idx=g.index;
 const key=[p.version,n.version,c.version,mode].join(':');
 if(st?.host===host&&st.key===key)return;
 if(!force&&st?.host===host&&st.mode===mode){if(st.pending!==key){st.pending=key;st.changed=performance.now();return;}if(performance.now()-st.changed<170)return;}
 if(st){st.hair.removeFromParent();st.hair.geometry.dispose();}
 let rng=73819; const rand=()=>{rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296;};
 const triCount=Math.floor((idx?.count??p.count)/3),kk=g.userData.kkCoat&&mode==='furLong',sampleCount=kk?108000:mode==='furLong'?100000:77000;
 const vp=[],vc=[],vn=[],vi=[],vw=[];
 const attr=(id,a)=>[a.getX(id),a.getY(id),a.getZ(id)];
 const len=v=>Math.hypot(...v)||1,unit=v=>{let l=len(v);return v.map(x=>x/l);};
 const cross=(a,b)=>[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]];
 const add=(a,b,t=1)=>a.map((x,i)=>x+b[i]*t);
 const weights=[];let total=0;
 for(let t=0;t<triCount;t++){const ids=[0,1,2].map(j=>idx?idx.getX(t*3+j):t*3+j);const [a,b,d]=ids.map(i=>attr(i,p));total+=Math.hypot(...cross(add(b,a,-1),add(d,a,-1)))*.5;weights.push(total);}
 if(total<.00001)return;
 function emit(v,color,skin,normal){vp.push(...v);vc.push(...color);vn.push(...normal);if(k&&sw){vi.push(k.getX(skin),k.getY(skin),k.getZ(skin),k.getW(skin));vw.push(sw.getX(skin),sw.getY(skin),sw.getZ(skin),sw.getW(skin));}}
 for(let t=0;t<sampleCount;t++){
  const q=rand()*total;let lo=0,hi=triCount-1;while(lo<hi){const med=(lo+hi)>>1;if(weights[med]<q)lo=med+1;else hi=med;}
  const ids=[0,1,2].map(j=>idx?idx.getX(lo*3+j):lo*3+j);
  let u=rand(),v=rand();if(u+v>1){u=1-u;v=1-v;}const ww=[1-u-v,u,v],blend=a=>[0,1,2].map(j=>ids.reduce((sum,id,i)=>sum+attr(id,a)[j]*ww[i],0));
  if(g.attributes.mokaPile && !g.attributes.mokaPile.getX(ids[0]))continue;const pos=blend(p),normal=unit(blend(n)),col=blend(c);if(col.reduce((a,b)=>a+b,0)<.105)continue;
  const axis=Math.abs(normal[1])>.85?[1,0,0]:[0,1,0],a=unit(cross(normal,axis)),b=unit(cross(normal,a));
  if(kk){
    // A curved ribbon follows the growth direction. Trim around eyes and boots.
    const [x,y,z]=pos,mask=g.attributes.mokaPile.getX(ids[0]);
    if(mask<.48||y<.23)continue;
    const edge=z>.20?Math.min(1,Math.max(0,(Math.hypot(x/.31,(y-1.238)/.177)-.91)*2.35)):1;
    if(edge<.08)continue;
    const wave=Math.sin(18*y+6*x+2*Math.sin(9*x+z*8)),flow=.36*wave+.23*Math.sin(17*x+6*z)+.13;
    const L=(.103+.053*rand())*edge*(Math.abs(x)>.55?.61:1);
    const tilt=(rand()-.5)*.28,fall=[flow+tilt,-1.12,.13*Math.cos(18*x)];
    const base=add(pos,normal,-.003),mid=add(add(pos,normal,L*.34),fall,L*.34);
    const end=add(add(pos,normal,L*(.45+.11*rand())),fall,L*.86);
    const tangent=unit(add(end,base,-1)),axis2=unit(cross(tangent,[0,0,1]));
    const side=unit(add(axis2,cross(tangent,axis2),rand()*2-1)),w0=.0028+rand()*.002;
    const shade=.84+rand()*.24+.08*wave,root=col.map(v=>v*.68),half=col.map(v=>v*shade),tip=col.map((v,i)=>Math.min(1,v*shade*1.14+[.044,.012,.019][i]));
    const skin=ids[ww.indexOf(Math.max(...ww))],l=add(base,side,-w0),r=add(base,side,w0),m=add(mid,side,-w0*.62),p2=add(mid,side,w0*.62);
    const nn=unit(add(normal,[flow*.26,.16,0]));
    emit(l,root,skin,nn);emit(r,root,skin,nn);emit(m,half,skin,nn);
    emit(m,half,skin,nn);emit(r,root,skin,nn);emit(p2,half,skin,nn);
    emit(m,half,skin,nn);emit(p2,half,skin,nn);emit(end,tip,skin,nn);
    continue;
  }
  const angle=rand()*Math.PI*2,side=add(a,b,Math.tan(angle*.5)*.2),side2=unit(cross(normal,side));
  const dir=unit(add(add(add(normal,a,(rand()-.5)*.32),b,(rand()-.5)*.32),[.14*Math.sin(pos[1]*14+pos[0]*6),-.48,.04],1));
  const length=(mode==='furLong'?.067:.032)*(0.65+rand()*.75),width=(mode==='furLong'?.0025:.0021)*(0.8+rand()*.4);
  const tip=add(pos,dir,length),tone=.89+rand()*.30,rootCol=col.map(x=>x*.90),tipCol=col.map(x=>Math.min(1,x*tone+.012));
  const skin=ids[ww.indexOf(Math.max(...ww))];
  for(const s of [unit(side),side2]){emit(add(pos,s,-width),rootCol,skin,normal);emit(add(pos,s,width),rootCol,skin,normal);emit(tip,tipCol,skin,normal);}
 }
 const geo=new THREE.BufferGeometry();
 geo.setAttribute('position',new THREE.BufferAttribute(new Float32Array(vp),3));geo.setAttribute('color',new THREE.BufferAttribute(new Float32Array(vc),3));geo.setAttribute('normal',new THREE.BufferAttribute(new Float32Array(vn),3));
 if(k&&sw){geo.setAttribute('skinIndex',new THREE.BufferAttribute(new Uint16Array(vi),4));geo.setAttribute('skinWeight',new THREE.BufferAttribute(new Float32Array(vw),4));}
 const hair=new host.constructor(geo,mokaFurMaterial);hair.name='PlushFibers';hair.userData.mokaFur=true;hair.position.copy(host.position);hair.quaternion.copy(host.quaternion);hair.scale.copy(host.scale);hair.frustumCulled=false;
 if(host.isSkinnedMesh){hair.bindMode=host.bindMode;hair.bind(host.skeleton,host.bindMatrix);}
 host.parent.add(hair);mokaFurCache.set(model,{hair,host,key,mode});
}
function mokaPictureLink(blob,name){
 let link=document.getElementById('picture-download');
 if(!link){link=document.createElement('a');link.id='picture-download';link.className='secondary';link.textContent='PNG 다운로드';link.style.cssText='display:inline-block;padding:8px 10px;background:white;border-radius:8px;color:#263c31;font-size:13px;font-weight:600';document.getElementById('save-picture').parentElement.append(link);}
 if(link.href.startsWith('blob:'))URL.revokeObjectURL(link.href);
 link.href=URL.createObjectURL(blob);link.download=name;link.hidden=false;
 return true;
}

function characterPicture() {
  if (!renderer) return Promise.resolve(null);
  const ratio=renderer.getPixelRatio();
  mokaFurSync(displayAvatar(),ui('finish').value,true);
  renderer.setPixelRatio(Math.min(2.2,3000/Math.max(renderer.domElement.clientWidth,renderer.domElement.clientHeight)));
  renderer.render(scene,camera);
  const frame=document.createElement('canvas');
  frame.width=renderer.domElement.width;
  frame.height=renderer.domElement.height;
  const context=frame.getContext('2d',{willReadFrequently:true});
  context.drawImage(renderer.domElement,0,0);
  renderer.setPixelRatio(ratio);
  // Trim the empty space around the character.
  const {data,width,height}=context.getImageData(0,0,frame.width,frame.height);
  let left=width,top=height,right=-1,bottom=-1;
  for (let y=0;y<height;y++) for (let x=0;x<width;x++) {
    if (data[(y*width+x)*4+3]<=8) continue;
    if (x<left) left=x;
    if (x>right) right=x;
    if (y<top) top=y;
    if (y>bottom) bottom=y;
  }
  if (right<0) return Promise.resolve(null);
  const margin=Math.round(Math.max(right-left,bottom-top)*.04);
  const picture=document.createElement('canvas');
  picture.width=right-left+1+margin*2;
  picture.height=bottom-top+1+margin*2;
  picture.getContext('2d').drawImage(frame,left-margin,top-margin,picture.width,picture.height,0,0,picture.width,picture.height);
  return new Promise(resolve=>picture.toBlob(resolve,'image/png'));
}
if (import.meta.env.DEV) {
  window.mokaCharacterPicture=characterPicture;
  window.mokaPose=pose=>applyPose(displayAvatar(),pose==='artwork'?avatar.artPose:pose);
}
ui('pose').addEventListener('change',()=>{
  const pose=ui('pose').value;
  stopPreview();
  if (pose==='rest') return;
  ui('pose').value=pose;
  applyPose(displayAvatar(),pose);
});
ui('save-picture').addEventListener('click',async()=>{
  const blob=await characterPicture();
  if (!blob) return;
  const stamp=new Date().toTimeString().slice(0,8).replaceAll(':','');
  if (mokaPictureLink(blob,`또다른나-${stamp}.png`)) ui('stage-hint').textContent='캐릭터 그림을 저장했어요.';
});
ui('ar-photo').addEventListener('click',async()=>{
  const blob=await ar.capture();
  if (!blob) {
    ui('ar-status').textContent='카메라가 켜진 뒤에 사진을 찍을 수 있어요.';
    return;
  }
  const stamp=new Date().toTimeString().slice(0,8).replaceAll(':','');
  const file=new File([blob],`또다른나-AR-${stamp}.png`,{type:'image/png'});
  try {
    if (navigator.canShare?.({files:[file]})) {
      await navigator.share({files:[file]});
      ui('ar-status').textContent='AR 사진을 저장했어요.';
      return;
    }
  } catch(error) {
    if (error.name==='AbortError') return;
  }
  const url=URL.createObjectURL(file);
  const link=document.createElement('a');
  link.href=url;
  link.download=file.name;
  link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1500);
  ui('ar-status').textContent='AR 사진을 저장했어요.';
});
ui('finish-ar-test').addEventListener('click',async event=>{
  const finish=event.currentTarget;
  const current=registration;
  if (!current || finish.disabled || finish.hidden) return;
  if (current.published) return closeAR();
  const status=ui('ar-publication-status');
  status.hidden=true;
  finish.disabled=true;
  ui('close-ar').disabled=true;
  finish.textContent='작품을 공개하고 있어요';
  try {
    await publishMarkerWork(current.date,current.id,current.file);
    current.published=true;
    ui('place-status').textContent='완료 · 관객도 같은 QR로 내 작품을 볼 수 있어요.';
  } catch(error) {
    status.textContent=error.message;
    status.hidden=false;
  } finally {
    finish.disabled=false;
    ui('close-ar').disabled=false;
    finish.textContent='작품 확정';
  }
  if (current.published) closeAR();
});
ui('sound-ar').addEventListener('click',event=>playCreatureSound(ui('ar-status'),Number(event.currentTarget.dataset.pitch)));
window.addEventListener('keydown',event=>{
  if (event.key==='Escape' && !ui('ar-overlay').hidden) closeAR();
});
window.addEventListener('pagehide',()=>{
  closeCamera();
  ar.stop();
});

let last=performance.now();
function draw(now) {
  const elapsed=Math.min((now-last)/1000,.06);
  last=now;
  if (renderer && ui('ar-overlay').hidden) {
    previewRule?.clearPose();
    if (motion.active) motion.update(now);
    else mixer?.update(elapsed);
    if (clayRecording) sampleClay(now);
    if (step==='ability') {
      const part=ui('rule-part').value;
      if (!previewRule?.active && !playingClay && bendableParts.includes(part) && ui('extension-settings').open) {
        partReaction(displayAvatar().model,part)(clayBend());
      }
      previewRule?.update(elapsed);
    }
    orbit.update();
    if (!rigOverlay.hidden) {
      camera.updateMatrixWorld();
      updateRigMarkers();
    }
    mokaFurSync(displayAvatar(),ui('finish').value);
    renderer.render(scene,camera);
  }
  requestAnimationFrame(draw);
}
requestAnimationFrame(draw);
frameModel(avatar.model,true);
refreshEditor();
updateMotionButtons();
updateAbilities();
if (publicMode) openPublicViewer();
else if (params.get('qr')==='1') openMarkerPrint();


const mokaExampleSpecs=[
 ['쭉쭉이 · 긴 팔로 기지개',0,0,'furLong','#ef3e28','#ff7351',0,0,-.65],
 ['두드림 · 큰 손으로 인사',0,0,'glossy','#3426b8','#414cff',0,0,.75],
 ['쿵쿵이 · 큰 발로 행진',0,0,'velvet','#8249c9','#c78af8',0,0,2.6],
 ['두리번 · 세 눈으로 옆보기',0,0,'clay','#ffac14','#ffdd47',0,0,-.45],
 ['둥실이 · 날개팔로 균형 잡기',0,0,'glass','#ed527d','#ffb8bc',0,0,1.65],
 ['소곤이 · 큰 귀로 듣기',0,0,'pearl','#12a293','#7ef0bb',0,0,-.9],
 ['폴짝이 · 무릎 접어 뛰기',0,0,'fur','#89bb1a','#c5ec34',0,0,1.7],
 ['성큼이 · 긴 다리로 걷기',0,0,'clay','#17265c','#383186',0,0,1.85],
 ['찰랑이 · 머리카락 휘날리기',0,0,'velvet','#113596','#195ddd',0,0,.35],
 ['활짝이 · 꽃잎 고개 들기',0,0,'fur','#ff9439','#ffdf64',0,0,-.58],
 ['꼬옥이 · 두 팔로 귀 가리기',0,0,'furLong','#d92968','#ff91a3',0,0,.56],
 ['반짝이 · 더듬이 흔들며 춤추기',0,0,'pearl','#6620bc','#df51cc',0,0,-1],
 ['구슬별 · 양손으로 무지개 들기',0,0,'glossy','#e46853','#ffb49a',0,0,.55],
 ['방울보 · 방울 다리로 뛰기',0,0,'glossy','#ce071b','#ff3425',0,0,-1.1],
 ['손바람 · 여러 손으로 인사하기',0,0,'velvet','#220f26','#4a2145',0,0,.84],
 ['빙글 · 동그란 얼굴로 기울기',0,0,'pearl','#2363cc','#9dd6ff',0,0,-1.05]
];
function mokaMakeExample(spec,av=createAvatar(),posed=true){
 const id=mokaExampleSpecs.indexOf(spec),J=av.joints,M=av.bodyMesh,B=M.skeleton.bones;
 const [rx,ry,leg,gap,lr,arm,ar,ey]=[
 [.42,.85,.52,.145,.053,1.04,.051,.36],
 [.51,.58,.32,.18,.105,.72,.105,.19],
 [.32,.45,.69,.22,.091,.51,.073,.16],
 [.66,.49,.51,.22,.048,.67,.039,.1],
 [.34,.67,.30,.13,.12,.87,.09,.34],
 [.34,.52,.51,.14,.086,.54,.064,.24],
 [.53,.53,.61,.24,.155,.61,.113,.19],
 [.25,.4,1.11,.159,.047,.77,.042,.21],
 [.21,.43,.86,.108,.052,.83,.046,.54],
 [.282,.422,.455,.139,.089,.57,.069,.532],
 [.51,.762,.245,.20,.15,.91,.129,.278],
 [.405,.59,.46,.18,.095,.65,.083,.205],[.325,.72,.62,.18,.084,.81,.072,.055],[.225,.46,.92,.175,.071,.91,.065,.59],[.49,.73,.55,.133,.037,.51,.09,.02],[.56,.56,.64,.117,.049,.47,.04,.085]][id];
 const CY=leg+ry*.82+.09,AY=CY+ry*.23,HY=CY+ey,pi=Math.PI,TAU=pi*2;
 const V=(...a)=>new THREE.Vector3(...a),C=x=>new THREE.Color(x),mix=(a,b,t)=>C(a).lerp(C(b),Math.max(0,Math.min(1,t))),ink='#191027',milk='#fff4dd',mint='#6ef2aa',pink='#fd4076',yellow='#ffcd1c',blue='#1647e3',red='#ec3128';
 const body=spec[4],light=spec[5];const verts=[],cols=[],faces=[],keys=[],weights=[],fuzz=[];
 const smooth=t=>(t=Math.max(0,Math.min(1,t)),t*t*(3-2*t));
 const bone=n=>B.indexOf(J[n]);
 J.Pelvis.position.set(0,leg+.09,0);J.Spine.position.set(0,ry*.64,0);J.Head.position.set(0,Math.max(AY+.08,HY-.12)-(leg+.09+ry*.64),0);
 const shoulder=rx*.84;
 for(const s of [-1,1]){const t=s>0?'L':'R';const A=J['UpperArm'+t],L=J['Thigh'+t];A.position.set(s*shoulder,AY-leg-.09-ry*.64,0);A.rotation.set(0,0,s*pi/2);J['Forearm'+t].position.set(0,-arm*.50,0);L.position.set(s*gap,0,0);L.rotation.set(0,0,0);J['Shin'+t].position.set(0,-leg*.5,0);av.wrists[t].set(s*(shoulder+arm),AY,0);av.ankles[t].set(s*gap,.09,0);
 for(const n of ['UpperArm','Thigh'])av.rest[n+t]=J[n+t].quaternion.clone();}
 av.model.updateMatrixWorld(true);
 const trunk=(x,y,z)=>{const h=smooth((y-HY+.23)/.25);return h>0?['Spine','Head',h]:['Pelvis','Spine',smooth((y-leg-.09)/(.65*ry))]};
 function dot(v,color,skin,hair){const [x,y,z]=v;const a=typeof skin==='function'?skin(x,y,z):[skin,skin,0];const c=typeof color==='function'?color(x,y,z):color;const k=typeof c==='string'?C(c):c;verts.push(x,y,z);cols.push(k.r,k.g,k.b);keys.push(bone(a[0]),bone(a[1]),0,0);weights.push(1-a[2],a[2],0,0);fuzz.push(hair);}
 function grid(n,m,fn,col,skin,hair,reverse=false){const base=verts.length/3;for(let i=0;i<=n;i++)for(let j=0;j<m;j++){dot(fn(i/n,j*TAU/m),col,skin,hair);if(i){let a=base+(i-1)*m+j,b=base+(i-1)*m+(j+1)%m;if(reverse)faces.push(a,b,a+m,b,b+m,a+m);else faces.push(a,a+m,b,b,a+m,b+m);}}}
 const pw=(a,p)=>Math.sign(a)*Math.abs(a)**p;
 function egg(c,r,col,skin='Head',hair=0,tilt=0,p=1,taper=0,detail=22){grid(detail,detail*2,(t,a)=>{let u=(t-.5)*pi,y=pw(Math.sin(u),p),s=pw(Math.cos(u),p)*(1-y*taper),x=s*pw(Math.cos(a),p)*r[0],z=s*pw(Math.sin(a),p)*r[2];y*=r[1];return [c[0]+x*Math.cos(tilt)-y*Math.sin(tilt),c[1]+y*Math.cos(tilt)+x*Math.sin(tilt),c[2]+z];},col,skin,hair);}
 function tube(points,radii,col,skin='Head',hair=0,n=28){
 let P=points.map(p=>V(...p));const f=t=>{let a=P.map(p=>p.clone());while(a.length>1)a=a.slice(1).map((p,i)=>a[i].lerp(p,t));return a[0]};
 let origin,side,up,rad,last=-1;
 grid(n,16,(t,a)=>{if(last!==t){last=t;origin=f(t);let tangent=f(Math.min(1,t+.001)).sub(f(Math.max(0,t-.001))).normalize();side=V(0,0,1).cross(tangent).normalize();up=tangent.clone().cross(side);const u=t*(radii.length-1),k=Math.min(radii.length-2,Math.floor(u));rad=(radii[k]+(radii[k+1]-radii[k])*(u-k))*Math.sqrt(Math.min(1,t*12,(1-t)*12));}return origin.clone().addScaledVector(side,Math.cos(a)*rad).addScaledVector(up,Math.sin(a)*rad).toArray()},col,skin,hair,true);
 }
 const baseCol=(x,y,z)=>{let u=(y-CY)/ry;let k=.37+.45*u+.13*Math.sin(x*6+u*2);
 if(id===3){const wave=Math.sin(17*x+3*Math.cos(y*8))+Math.cos(y*16+2*x);return mix('#ff9e09','#ffde32',k).lerp(C(pink),smooth((wave-.72)/.69)).lerp(C('#e54a1d'),smooth((-wave-.76)/.68))}
 if(id===6)return mix('#57880c','#cbef45',k);
 if(id===7)return mix(body,'#ffd83c',smooth((Math.sin(y*21+4*x)-.15)/.5));
 if(id===8)return mix('#102178','#3d8beb',Math.exp(-((u*.95)**2+(x*7)**2)));
 if(id===11)return mix('#7128e9','#ff71bc',.45+.37*Math.sin(8*y+5*x+4*z));
 return mix(body,light,k)};
 const depth=rx*[.89,.88,.92,.59,.92,.87,.91,.84,.91,.84,.82,.9,.86,.88,.64,.8][id];
 const exponent=[.85,.98,.85,.78,.84,1,.94,.8,.98,.95,.88,.92,.92,.96,.81,1][id], taper=[.09,.27,-.08,.03,-.05,.18,.02,.12,.02,.26,.152,.17,.42,.21,.1,0][id];
 
// Sample a smooth union in bind space. One surface-net vertex per boundary cell.
const handR=ar*(id===1?1.96:id===10?1.31:id===7?1.6:1.15);
const footR=id===2?.19:id===7?.128:id===0?.114:Math.min(lr*1.28,gap*.95);
const power=2/exponent, bendY=id===8?.17:id===7?-.14:id===3?-.10:0;
const sclamp=q=>Math.max(0,Math.min(1,q));
const union=(a,b,k)=>Math.min(a,b)-Math.max(0,k-Math.abs(a-b))**2/(4*k);
const headSize=({2:[.375,.32,.3],5:[.323,.28,.263],7:[.397,.24,.231],8:[.281,.282,.26],9:[.311,.27,.239],13:[.173,.16,.168]})[id];
const headTint=({2:light,5:light,7:'#17132a',8:'#204cb9',9:'#ffce47',13:'#108ac6'})[id];
const reach=shoulder+arm;
const rootK=Math.min(.16,ar*1.65,ry*.34),hipK=Math.min(.135,lr*1.38,gap*.84);
function field(x,y,z,emit=false){
 const X=Math.abs(x),side=x>0?'L':'R',h=(y-CY)/ry,k=Math.max(.25,1-h*taper);
 let d=rx*((Math.pow(X/(rx*k),power)+Math.pow(Math.abs(h),power)+Math.pow(Math.abs(z)/(depth*k),power))**(1/power)-1);
 let dh=99;
 if(headSize){const [a,b,c]=headSize;dh=(Math.sqrt((x/a)**2+((y-HY)/b)**2+(z/c)**2)-1)*c;d=union(d,dh,.074)}
 if(id===14)d=union(d,(Math.sqrt((x/.68)**2+((y-CY)/.268)**2+(z/.331)**2)-1)*.28,.11);
 const u=sclamp((X-shoulder)/arm),v=sclamp((leg+.09-y)/leg);
 const ay=AY+3*bendY*u*(1-u)*(1-2*u),az=u*u*(.105-.06*u);
 const footD=footR*(Math.sqrt(((X-gap)/footR)**2+((y-.086)/(footR*(id===2?.55:.72)))**2+((z-footR*.45)/(footR*1.59))**2)-1);
 let upper=Math.sqrt(Math.max(0,shoulder*.78-X,X-reach)**2+(y-ay)**2+(z-az)**2)-ar*(1.13-.30*u);
 const palm=Math.sqrt((X-reach)**2+(y-AY)**2+((z-.045)*1.19)**2)-handR;
 upper=union(upper,palm,ar*.57);
 const lx=gap+(id===8?.42*v*v*(1-v):0);
 let lower=Math.sqrt((X-lx)**2+Math.max(0,y-leg-.17,.08-y)**2+z*z)-lr*(1.1-.32*v);
 lower=union(lower,footD,.52*lr);
 if(id===13){
 const m=Math.round(u*5)/5,n=Math.round(v*5)/5;
 upper=union(upper,Math.sqrt((X-shoulder-m*arm)**2+(y-AY)**2+(z-.044*m)**2)-(.087+.036*Math.cos(5*m)**2),.029);
 lower=union(lower,Math.sqrt((X-gap)**2+(y-leg*(1-n)-.099)**2+z*z)-1.24*(.087+.036*Math.cos(5*n)**2),.027);
 }
 const du=union(d,upper,rootK),result=union(du,lower,hipK);
 if(!emit)return result;
 const wa=smooth(.5+(d-upper)/(2*rootK)),wl=smooth(.5+(du-lower)/(2*hipK));
 const a=wa*(1-wl),l=wl,b=1-a-l;
 let col=baseCol(x,y,z);
 if(headSize)col.lerp(C(headTint),smooth((y-HY+.72*headSize[1])/(.64*headSize[1])));
 let limb=([red,body,'#aa71de','#ef5139','#fc93ad','#31b9a6',body,'#27155c','#2460b6','#159780',body,body,body,body,'#fa1431','#61b6ed'])[id];
 let glove=([red,'#ff6d30','#ffe599','#401e44','#ed3250','#ecda88',body,'#ffa3c8','#73f0b5','#83dfa8',light,'#6cefc9','#ffdbab',red,'#11baba','#f65c94'])[id];
 let shoeCol=['#4baf44','#655cf5','#cbf24b','#23142f','#ef3546','#1c9186','#d2ec46',x>0?'#ed529f':'#2e62ff','#7ae9af','#137d6c','#9749d5',x>0?'#73efc8':'#ff9856',x>0?'#cc4331':'#ed9928',red,'#10babc','#549cef'][id];
 const legCol=id===7?'#15132c':id===0?'#e42f32':id===3?'#ca3933':col;
 col.lerp(mix(limb,glove,smooth((X-reach+handR*1.44)/handR)),wa).lerp(mix(legCol,shoeCol,smooth((.09+footR*1.1-y)/(.68*footR))),wl);
 const [p,q,r]=trunk(x,y,z);
 const m=a>l?smooth((u-.28)/.43):smooth((v-.29)/.4);
 verts.push(x,y,z);cols.push(col.r,col.g,col.b);
 keys.push(bone(p),bone(q),bone((a>l?'UpperArm':'Thigh')+side),bone((a>l?'Forearm':'Shin')+side));
 weights.push(b*(1-r),b*r,(a+l)*(1-m),(a+l)*m);
 fuzz.push(id===9 && y>HY-.31?0:Math.max(0,b+(id===6||id===10?a:0)+(id===6?l:0)));
}
const step=(id===7||id===8)?Math.min(.0185,ar*.425,lr*.44):Math.min(.021,ar*.44,lr*.46),extent=reach+handR+.065;
const nx=2*Math.ceil(extent/step)+1,ny=Math.ceil((CY+Math.max(ry,ey+(headSize?.[1]||0))+.30)/step),nz=2*Math.ceil((Math.max(depth*1.24,footR*2.3,handR,.35)+.055)/step)+1;
const plane=nx*ny,offset=[1,nx,plane],cells=new Int32Array(plane*nz).fill(-1),samples=new Float32Array(cells.length);
const X0=-step*(nx-1)/2,Y0=-.16,Z0=-step*(nz-1)/2;
for(let z=0,i=0;z<nz;z++)for(let y=0;y<ny;y++)for(let x=0;x<nx;x++,i++)samples[i]=field(X0+x*step,Y0+y*step,Z0+z*step);
const corners=[0,1,nx,nx+1,plane,plane+1,plane+nx,plane+nx+1];
for(let z=0;z<nz-1;z++)for(let y=0;y<ny-1;y++)for(let x=0;x<nx-1;x++){
 const i=x+y*nx+z*plane,negative=samples[i]<0;
 let k=1;while(k<8&&(samples[i+corners[k]]<0)===negative)k++;
 if(k===8)continue;
 let xx=0,yy=0,zz=0,count=0;
 for(let j=0;j<7;j++)for(let t=0;t<3;t++){
 const bit=1<<t;if(j&bit)continue;
 const v=samples[i+corners[j]],w=samples[i+corners[j|bit]];if((v<0)===(w<0))continue;
 const f=v/(v-w);xx+=(j&1)+(t===0?f:0);yy+=((j>>1)&1)+(t===1?f:0);zz+=(j>>2)+(t===2?f:0);count++;
 }
 const a=cells[i]=verts.length/3;
 field(X0+(x+xx/count)*step,Y0+(y+yy/count)*step,Z0+(z+zz/count)*step,true);
 for(let j=0;j<3;j++){
 if((samples[i+offset[j]]<0)===negative)continue;
 const u=offset[(j+1)%3],v=offset[(j+2)%3],b=cells[i-u],c=cells[i-u-v],d=cells[i-v];
 if(b<0||c<0||d<0)throw Error('Body outside grid '+id);
 if(negative)faces.push(a,b,c,a,c,d);else faces.push(a,d,c,a,c,b)
 }
}
const solidCount=verts.length/3,solidIndices=faces.length;
const pose={};const turn=(n,z=0,x=0,y=0)=>pose[n]=[x,y,z];
 const angles=[
 [[.54,.48],[.28,.47],.29,.12],[[.52,.82],[-1.11,-.23],-.14,.1],
 [[-.72,-.35],[-.16,.34],.10,-.14], [[-1.16,.14],[-1.12,-.4],.12,-.09],
 [[.12,.17],[-.11,-.31],.23,-.1],[[-.95,-.24],[.15,.95],-.29,-.22],
 [[.36,.52],[.2,.73],.12,.13],[[-1.22,-.14],[-.77,-.22],-.09,.1],
 [[-.42,.59],[.23,-.42],-.24,-.26],[[.28,.86],[-.87,-.27],.13,.08],
 [[-.34,2.54],[-.43,2.62],.018,-.17],[[.38,.75],[-.49,.37],.24,-.22],[[.47,1.02],[.47,1.02],0,0],[[-.94,-.88],[-.4,-1.3],-.15,.14],[[.06,.22],[.11,-.26],.02,.04],[[-1.06,.51],[-.91,-.31],.2,-.18]][id];
 turn('Spine',angles[2]);turn('Head',angles[3]);
 for(const s of [-1,1]){
 const t=s>0?'L':'R',A='UpperArm'+t,F='Forearm'+t,L='Thigh'+t,K='Shin'+t;
 const a=angles[s>0?0:1];turn(A,s*a[0],id===10?-.87:0,0);turn(F,s*a[1],id===10?-.23:0,0);
 let stride=[[[.18,0],[-.14,0]],[[.12,0],[-.2,0]],[[.5,-.69],[-.16,.14]],[[.12,0],[-.22,.1]],[[.41,-.08],[-.14,0]],[[.1,0],[-.33,.05]],[[.69,-.46],[-.65,-.33]],[[.39,-.27],[-.39,.31]],[[.71,.16],[-.02,-.12]],[[.07,0],[-.21,.2]],[[.02,0],[-.02,0]],[[.17,0],[-.6,.33]],[[.1,0],[-.1,0]],[[.62,-.5],[-.51,.51]],[[.08,0],[-.04,0]],[[.23,0],[-.05,0]]][id][s>0?0:1];turn(L,stride[0],stride[1]);turn(K,id===6?-s*.48:id===8&&s>0?.58:id===11&&s<0?-.62:0,id===6?1.13:id===7&&s<0?.42:id===2&&s>0?.17:0);
 const askin=(x,y,z)=>[A,F,smooth(((s*x-shoulder)/arm-.32)/.36)], lskin=(x,y,z)=>[L,K,smooth(((leg+.09-y)/leg-.35)/.3)];
 const ax=q=>s*(shoulder+q*arm),tip=ax(1),lx=s*gap;
 const sleeve=[red,body,'#aa71de','#ef5139','#fc93ad','#31b9a6',body,'#27155c','#2460b6','#159780',body,body,body,body,'#fa1431','#61b6ed'][id];
 const shoe=['#4baf44','#655cf5','#cbf24b','#23142f','#ef3546','#1c9186','#d2ec46',s>0?'#ed529f':'#2e62ff','#7ae9af','#137d6c','#9749d5',s>0?'#73efc8':'#ff9856',s>0?'#cc4331':'#ed9928',red,'#10babc','#549cef'][id];
 const hand=[red,'#ff6d30','#ffe599','#401e44','#ed3250','#ecda88',body,'#ffa3c8','#73f0b5','#83dfa8',light,'#6cefc9','#ffdbab',red,'#11baba','#f65c94'][id];
 const bend=id===8?.17:id===7?-.14:id===3?-.10:0;
 if(id===12)for(let j=-1;j<=1;j++)egg([lx+j*.088,.078,.103],[.069,.079,.107],['#585278','#9dcfd2','#e8a32b'][j+1],K)
 if(id===14){egg([ax(.55),AY,0],[.19,.145,.14],sleeve,askin,0,0,.55)
 for(const d of [-1,1]){let x=s*.62,y=CY+d*.58;egg([s*.37,CY+d*.38,0],[.38,.14,.13],body,trunk,0,d*s*.8);egg([s*.515,CY+d*.49,0],[.137,.126,.15],red,trunk,0,d*s*.8,.5);egg([x,y,0],[.128,.097,.112],hand,trunk,0,d*s*.8);for(let j=-1;j<=1;j++)tube([[x,y,0],[x+s*.11,y+d*.11,0],[x+s*(.16+j*.058),y+d*(.16-j*.058),0]],[.025,.023],hand,trunk)}}
 if(id===4){grid(40,32,(u,a)=>{const r=Math.sin(pi*u)**.55;return [ax(u-.02),AY-.22*r+.25*r*Math.cos(a)+.03*Math.cos(7*pi*u),.11*r*Math.sin(a)]},(x,y,z)=>mix('#ffbcba','#ea496b',Math.abs(x)),askin,0);}
 const hr=ar*(id===1?1.96:id===10?1.31:id===7?1.6:1.15);
 if([0,1,3,7,12,14].includes(id))for(let k=-1;k<=1;k++)tube([[tip,AY+k*hr*.4,.055],[tip+s*hr,AY+k*hr*.8,.05],[tip+s*hr*(k===0?1.96:1.67),AY+k*hr*1.18,.054]],[hr*.33,hr*.29,hr*.24],hand,F,0,14);
 if(id===0)egg([lx,.20,.005],[.088,.185,.088],shoe,K,0,0,.44);
 const foot=id===2?.245:id===7?.141:id===0?.114:Math.min(lr*1.28,gap*.95);
 if(id===2||id===7)for(let k=0;k<3;k++)egg([lx,.086+foot*.52,foot*(.57+.29*k)],[foot*.61,.014,.019],milk,K);
 }
 let fz=depth*Math.sqrt(Math.max(.1,1-(ey/ry)**2))*(1-taper*ey/ry);
 const hc=[0,HY,0];
 if(id===12){
 const beads=['#421b26','#fa7212','#475422','#ffecd2','#8bc5cc','#c22b17','#ffba11','#95422a','#feb235','#f6e9c3'];
 for(const s of [-1,1])for(let j=0;j<5;j++){const t=pi*(.04+.92*j/9),dx=.66*Math.cos(t)-shoulder-arm*.5*Math.cos(.47),dy=.575+.656*Math.sin(t)-arm*.5*Math.sin(.47);egg([s*(shoulder+.5*arm+dx*Math.cos(1.49)+dy*Math.sin(1.49)),AY-dx*Math.sin(1.49)+dy*Math.cos(1.49),.045],[.111,.115,.11],beads[s>0?j:9-j],s>0?'ForearmL':'ForearmR')}
 egg([0,HY,.272],[.154,.138,.085],'#d4de57');fz=.357;
 for(let j=0;j<5;j++){let t=j*TAU/5;egg([.064*Math.sin(t),CY+.49+.064*Math.cos(t),.17],[.05,.1,.04],'#592c45','Head',0,-t)}
 }
 if(id===13){fz=.17;for(let j=-1;j<=1;j++)egg([.08*j,HY+.126,0],[.042,.063,.042],'#179feb')}
 if(id===14){fz=.338;egg([0,CY+.66,0],[.223,.12,.2],red);egg([0,CY+.8,0],[.15,.15,.13],'#11baba');for(let j=-1;j<=1;j++)tube([[0,CY+.83,0],[j*.1,CY+.95,0],[j*.122,CY+1.055,0]],[.035,.026],'#11baba')}
 if(id===15){egg([0,HY,depth-.032],[.205,.195,.113],'#ff456e');fz=depth+.084;for(let j=0;j<8;j++){let t=j*TAU/8;egg([.2*Math.cos(t),HY+.20*Math.sin(t),depth-.04],[.066,.022,.025],'#16214a','Head',0,t)}}
 if(id>=12)egg([0,HY-(id===12?.052:.077),fz],[.037,.011,.012],id===14?milk:ink)

 if(id===0){egg([-.10,CY+ry+.029,0],[.233,.042,.205],'#458523','Head',0,.28);egg([-.115,CY+ry+.118,0],[.155,.121,.145],'#96c72d','Head',0,.28,.73,.24);}
 if(id===1){for(let i=-1;i<=1;i++)egg([i*.11,CY+ry-.018,0],[.087,.12+.065*(1-Math.abs(i)),.086],i===0?'#ff5d38':'#5849ff','Head',0,-i*.34);}
 if(id===2){fz=.302;for(let k=0;k<3;k++)egg([-.17+.17*k,HY+.245,0],[.097,.14+.056*(k===1),.10],k===1?yellow:body,'Head',0,.43-.42*k);}
 if(id===3){for(const s of [-1,1])egg([s*.64,HY+.02,-.025],[.135,.16,.085],'#ff8c39','Head',0,s*.19);}
 if(id===4){for(let k=0;k<4;k++)for(const s of [-1,1])egg([s*.067,CY-.13+k*.081,depth*.96],[.052,.054,.029],'#ffd1b9',trunk);}
 if(id===5){fz=.27;for(const s of [-1,1]){for(let i=-2;i<=2;i++){const u=i*.28;egg([s*(.235+.275*Math.cos(u)),HY+.06+.30*Math.sin(u),-.065],[.31,.115,.119],i%2?'#48d1ac':'#87e3c0','Head',0,s*u,1,.01); }egg([s*.355,HY+.05,.047],[.115,.155,.059],'#ff9c70','Head',0,s*.32);}}
 if(id===6){for(const s of [-1,1])egg([s*.165,CY+ry-.025,0],[.115,.18,.13],'#608718','Head',1,-s*.28);for(let i=0;i<9;i++){let a=TAU*i/9;egg([.45*Math.cos(a),CY+.45*Math.sin(a),.255],[.037,.04,.042],'#ffe564',trunk);}}
 if(id===7){fz=.236;for(let k=-2;k<=2;k++)egg([.134*k,HY+.19-.017*k*k,0],[.044,.105,.037],k%2?pink:yellow,'Head',0,-k*.4);}
 if(id===8){fz=.26;
 for(let i=0;i<11;i++){let a=-.77+i*.465,u=Math.cos(a),v=Math.sin(a),r=.59+.11*Math.sin(7*i);const tip=[r*u-.15*v,HY+r*v+.08*u,-.06];tube([[.17*u,HY+.16*v,0],[.39*u+.16*v,HY+.35*v-.12*u,-.065],[.46*u-.23*v,HY+.46*v+.18*u,-.10],tip],[.106,.08,.05,.038],(x,y,z)=>mix('#10256b','#72e7b5',smooth((Math.hypot(x,y-HY)-r+.14)/.15)),'Head');egg(tip,[.046,.045,.044],'#7deab7');}}
 if(id===9){
   fz=.242;
   // Tapered petal roots, with a short pile only on the outer corolla.
   for(let k=0;k<8;k++){
     const a=(k+.47)*TAU/8+.035*Math.sin(k*4),dx=Math.cos(a),dy=Math.sin(a);
     const length=.24+.022*Math.cos(3*a),r=.398+.014*Math.sin(k*3);
     const blush=(x,y,z)=>mix('#ff983b',k%2?'#ff477c':'#fa639e',smooth((dx*x+dy*(y-HY)-.235)/.38));
     egg([r*dx,HY+r*dy,-.065+.024*(k%2)],[.157,length,.105],blush,'Head',1,a-pi/2,.87,-.29,32);
   }
   for(let k=0;k<9;k++){
     const a=k*TAU/9;
     egg([.246*Math.sin(a),HY-.271+.034*Math.cos(a),.204*Math.cos(a)],[.113,.085,.097],k%2?'#0eaa86':'#21bd96','Head',0,.22*Math.sin(a));
   }
   for(const side of [-1,1]){
     egg([side*.174,HY-.046,.197],[.055,.028,.016],'#ff7556','Head',0,side*.1);
     tube([[side*.064,HY+.091,.221],[side*.096,HY+.105,.218],[side*.13,HY+.094,.206]],[.009,.014,.009],'#a45232');
   }
   tube([[-.065,HY-.062,.235],[0,HY-.099,.231],[.065,HY-.062,.235]],[.008,.015,.008],'#672536');
 }
 if(id===10){
   egg([0,HY,fz-.008],[.305,.174,.116],'#ff797f','Head',0,0,.89,0,34);
   fz+=.106;
   for(const s of [-1,1])egg([s*.202,HY-.048,fz-.035],[.068,.061,.045],'#ff4759');
   tube([[-.044,HY-.078,fz+.002],[0,HY-.057,fz+.008],[.044,HY-.078,fz+.002]],[.009,.012,.009],'#521935');
 }
 if(id===11){for(let k=-3;k<=3;k++){const a=.37*k,tip=[.54*Math.sin(a),CY+.76*Math.cos(a)+.13,0];tube([[.27*Math.sin(a),CY+.4*Math.cos(a),0],[.43*Math.sin(a),CY+.62*Math.cos(a),.06],tip],[.058,.037,.031],body);egg(tip,[.081,.083,.083],k%2?'#7cf2cb':'#fdda19');}}
 const [count,sep,er,gx,gy]=[[2,.091,.084,-.012,.009],[2,.115,.046,.014,.013],[2,.12,.069,.025,-.007],[3,.201,.102,.044,.006],[2,.10,.049,.014,0],[2,.076,.037,-.008,0],[2,.134,.085,.014,.018],[2,.127,.07,.026,-.004],[2,.083,.051,.015,0],[2,.096,.042,.004,.01],[2,.106,.044,.001,.007],[2,.103,.064,-.01,.013],[2,.051,.016,0,0],[2,.043,.022,0,.004],[2,.103,.043,.008,0],[2,.063,.048,.006,.002]][id];
 for(let i=0;i<count;i++){
 const x=sep*(count===3?i-1:2*i-1),y=HY+(id===3?.027*Math.sin(5*i):0),z=fz-.5*fz*(x/(id===8?.29:rx))**2+(id===0?.065:id===6?.047:.003);
 const white=[0,2,3,6,7,8,9,11,14,15].includes(id),q=white?er*.51:er;
 if(white)egg([x,y,z],[er,er*1.1,er*.75],milk);
 egg([x+gx,y+gy,z+(white?er*.62:0)],[q,q*1.1,q*.76],id===4?'#117587':ink);
 egg([x+gx-q*.27,y+gy+q*.37,z+(white?er*.62:0)+q*.64],[q*.171,q*.181,q*.14],'#fffef4');
 }
 if(id===0){tube([[-.104,HY-.133,fz+.067],[-.035,HY-.222,fz+.095],[.12,HY-.113,fz+.076]],[.016,.022,.015],yellow);}
 if(id===0||id===7||id===5)egg([0,HY-.078,fz+.055],[.062,.053,.055],id===0?yellow:pink);
 if([1,3,6].includes(id)){const yy=HY-[.10,.102,.13,.216,.11,.11,.14,.1,.12,.1,.1,.1][id],z=id===3?depth+.01:id===9?fz-.007:depth+.013;
 egg([0,yy,z],[id===3?.135:.065,id===6?.062:.031,.027],'#4b162d','Head',0,id===3?-.08:0,.75);
 if(id===3)for(let k=-2;k<=2;k++)egg([k*.042,yy+.009-.003*k,z+.024],[.018,.013,.009],milk);}
 const g=new THREE.BufferGeometry();
 const attr=(name,array,n)=>g.setAttribute(name,new THREE.BufferAttribute(array,n));
 attr('position',new Float32Array(verts),3);attr('color',new Float32Array(cols),3);attr('skinIndex',new Uint16Array(keys),4);attr('skinWeight',new Float32Array(weights),4);attr('mokaPile',new Float32Array(fuzz),1);g.userData.kkCoat=id===10;
 g.setIndex(faces);g.computeVertexNormals();
 g.userData.solidCount=solidCount;g.userData.solidIndices=solidIndices;g.computeBoundingSphere();g.computeBoundingBox();M.geometry.dispose();M.geometry=g;M.boundingBox=null;M.boundingSphere=null;M.bind(M.skeleton);M.skeleton.update();
 mokaExampleFinish(av,spec[3]);av.model.userData.studioBody=true;av.artPose=pose;if(posed)applyPose(av,pose);mokaFurSync(av,spec[3],true);return av;
}
function mokaExampleFinish(av,finish){
 setFinish(finish.startsWith('fur')?'velvet':finish==='glass'?'pearl':finish);
 const mat=av.bodyMesh.material;Object.assign(mat,finish==='glass'?{transmission:.20,thickness:.34,ior:1.38,roughness:.2,clearcoat:1,iridescence:.45}:{transmission:0,thickness:0,ior:1.5});mat.needsUpdate=true;
}
async function mokaCaptureExample(av,spec){
 const art=new THREE.Scene();art.environment=scene.environment;
 for(const child of scene.children)if(child.isLight){const light=child.clone();light.intensity*=light.isHemisphereLight?.38:.65;art.add(light);}art.environmentIntensity=.36;
 art.add(av.model);art.updateMatrixWorld(true);av.model.traverse(o=>{if(o.isSkinnedMesh)o.skeleton.update();});
 const bb=new THREE.Box3().setFromObject(av.model,true),center=bb.getCenter(new THREE.Vector3()),size=bb.getSize(new THREE.Vector3()),r=Math.max(size.x,size.y,size.z)*.60;
 const cam=new THREE.OrthographicCamera(-r,r,r,-r,.1,30);cam.position.copy(center).add(new THREE.Vector3(spec[8],.25,6));const turnView=new URLSearchParams(location.search).get('viewpoint');
 if(['front','side','back'].includes(turnView)){
   cam.position.copy(center);cam.position[turnView==='side'?'x':'z']+=turnView==='back'?-6:6;
 }
 cam.lookAt(center);
 const pixel=renderer.getPixelRatio(),ow=renderer.domElement.width/pixel,oh=renderer.domElement.height/pixel;
 let frame=document.createElement('canvas');frame.width=1024;frame.height=1024;const ctx=frame.getContext('2d',{willReadFrequently:true});
 const exp=renderer.toneMappingExposure;try{renderer.toneMappingExposure=.73;renderer.setPixelRatio(1);renderer.setSize(1024,1024,false);renderer.render(art,cam);ctx.drawImage(renderer.domElement,0,0);}
 finally{renderer.toneMappingExposure=exp;renderer.setSize(ow,oh,false);renderer.setPixelRatio(pixel);art.remove(av.model);}
 const data=ctx.getImageData(0,0,1024,1024).data;let x0=1024,y0=1024,x1=-1,y1=-1;
 for(let y=0;y<1024;y++)for(let x=0;x<1024;x++)if(data[(y*1024+x)*4+3]>5){x0=Math.min(x0,x);y0=Math.min(y0,y);x1=Math.max(x1,x);y1=Math.max(y1,y);}
 if(x1<0)throw Error('캐릭터 렌더링이 비어 있어요');
 const w=x1-x0+1,h=y1-y0+1,pad=12,s=Math.min(1,850/Math.max(w,h));const crop=document.createElement('canvas');crop.width=Math.ceil(w*s)+pad*2;crop.height=Math.ceil(h*s)+pad*2;
 crop.getContext('2d').drawImage(frame,x0,y0,w,h,pad,pad,w*s,h*s);
 return new Promise(resolve=>crop.toBlob(resolve,'image/png'));
}
async function exportMokaCutout(spec){
 const panel=document.createElement('section');
 panel.style.cssText='position:fixed;inset:0;z-index:99999;display:grid;place-content:center;justify-items:center;background:#f5f4ef;color:#18281e;gap:12px';
 document.body.append(panel);panel.textContent='캐릭터를 렌더링하고 있어요';
 try{
 const av=mokaMakeExample(spec),blob=await mokaCaptureExample(av,spec);
 const img=new Image(),link=document.createElement('a');
 img.src=URL.createObjectURL(blob);img.alt=spec[0];img.style.cssText='max-width:90vw;max-height:78vh';
 link.href=img.src;link.download='MOKA-'+(mokaExampleSpecs.indexOf(spec)+1)+'.png';link.textContent=spec[0]+' · 투명 PNG 저장';
 panel.replaceChildren(img,link);
 mokaFurSync(av,'clay',true);
 av.model.traverse(o=>{if(o.isMesh)o.geometry?.dispose()});
 }catch(err){panel.textContent=err.message}
}
const cutoutSpec=mokaExampleSpecs[Number(new URLSearchParams(location.search).get('cutout'))-1];
if(cutoutSpec)exportMokaCutout(cutoutSpec);
function mokaInstallExampleGallery(){
 const panel=document.createElement('section');panel.style.cssText='position:fixed;inset:0;z-index:99999;background:#f8f4ee;overflow:auto;padding:32px;font-family:system-ui;color:#23382f';
 const title=document.createElement('h1');title.textContent='또 다른 나 · 열여섯 가지 몸짓';panel.append(title);
 const button=document.createElement('button');button.textContent='16개 캐릭터 제작';button.style.cssText='padding:12px 20px;background:#23382f;color:white;border-radius:12px;border:0;font-weight:700';panel.append(button);
 const status=document.createElement('p');status.setAttribute('role','status');panel.append(status);
 const grid=document.createElement('div');grid.style.cssText='display:grid;grid-template-columns:repeat(auto-fit,minmax(254px,1fr));gap:18px';panel.append(grid);
 button.addEventListener('click',async()=>{
  button.disabled=true;grid.replaceChildren();let ok=0; const atlas=document.createElement('canvas');atlas.width=2560;atlas.height=2560;const atlasCtx=atlas.getContext('2d');
  for(let i=0;i<mokaExampleSpecs.length;i++){
   const spec=mokaExampleSpecs[i];status.textContent=(i+1)+' / 16 · '+spec[0];
   try{
    const av=mokaMakeExample(spec);const blob=await mokaCaptureExample(av,spec);if(!blob)throw Error('PNG 저장 실패');
    const id=String(i+1).padStart(2,'0');const link=document.createElement('a');link.id='moka-example-download-'+id;link.download='MOKA-'+id+'.png';link.href=URL.createObjectURL(blob);link.setAttribute('aria-label',id+' '+spec[0]+' PNG');
    link.style.cssText='display:flex;flex-direction:column;align-items:center;gap:12px;text-decoration:none;color:#23382f;background:#fff;border-radius:16px;padding:14px;font-weight:700;text-align:center;word-break:keep-all;font-size:15px';
    const img=document.createElement('img');img.src=link.href;img.alt=spec[0];img.style.cssText='width:100%;height:215px;object-fit:contain';link.append(img,document.createTextNode(spec[0]));const tile=document.createElement('div');tile.style.cssText='display:grid;gap:5px;align-content:start';tile.append(link);const edit=document.createElement('a');edit.href=location.pathname+'?design='+id;edit.textContent='이 몸으로 시작하기';edit.style.cssText='text-align:center;font-size:13px;color:#23644c;padding:7px;background:#e7f0e9;border-radius:8px';tile.append(edit);grid.append(tile);ok++;const bitmap=await createImageBitmap(blob);const aScale=Math.min(620/bitmap.width,620/bitmap.height),aw=bitmap.width*aScale,ah=bitmap.height*aScale;atlasCtx.drawImage(bitmap,(i%4)*640+(640-aw)/2,Math.floor(i/4)*640+(640-ah)/2,aw,ah);bitmap.close();
    mokaFurSync(av,'clay',true);av.model.traverse(o=>{if(o.isMesh)o.geometry?.dispose();});
   }catch(err){const e=document.createElement('p');e.textContent=spec[0]+' · '+err.message;grid.append(e);console.error(err)}
   mokaExampleFinish(displayAvatar(),ui('finish').value);
   await new Promise(r=>setTimeout(r,50));
  }
  const bundle=await new Promise(resolve=>atlas.toBlob(resolve,'image/png'));const all=document.createElement('a');all.id='moka-atlas-download';all.download='MOKA-studio-sixteen.png';all.href=URL.createObjectURL(bundle);all.textContent='16종 투명 이미지 저장';all.style.cssText='display:inline-block;padding:14px 20px;background:#24614b;color:white;border-radius:10px;margin:12px;text-decoration:none;font-weight:700';status.replaceChildren(document.createTextNode(ok+' / 16 완료 '),all);button.disabled=false;
 });document.body.append(panel);button.click();
}

if(params.get('examples')==='1')mokaInstallExampleGallery();
if(params.has('design')){const index=Number(params.get('design'))-1;if(mokaExampleSpecs[index]){const spec=mokaExampleSpecs[index];mokaMakeExample(spec,avatar,false);bodyFormBase=avatar.bodyMesh.geometry.getAttribute('position').array.slice();ui('finish').value=spec[3];frameModel(avatar.model,true);refreshEditor();ui("pose").add(new Option("작품 자세","artwork"));ui("pose").value="artwork";applyPose(avatar,avatar.artPose);if(renderer){renderer.toneMappingExposure=.84;scene.environmentIntensity=.48;orbit.minZoom=.32;frameModel(avatar.model,true);}}}
