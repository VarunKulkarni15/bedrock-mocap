export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface SerializedEnchant {
  id: string;
  lvl: number;
}

export interface SerializedItem {
  typeId: string;
  glint: boolean;
  ench?: SerializedEnchant[];
}

export interface EquipmentSnapshot {
  mainhand?: SerializedItem;
  offhand?: SerializedItem;
  head?: SerializedItem;
  chest?: SerializedItem;
  legs?: SerializedItem;
  feet?: SerializedItem;
}

export interface BlockChange {
  tick: number;
  pos: Vec3;
  beforeBlockId: string;
  beforeStates: Record<string, boolean | number | string>;
  afterBlockId: string;
  afterStates: Record<string, boolean | number | string>;
}

export interface BlockHitEvent {
  tick: number;
  pos: Vec3;
  blockId?: string;
}

export interface MobHitEvent {
  tick: number;
  mobId: string;
}

export interface MobDeathEvent {
  tick: number;
  mobId: string;
}

export interface CritHitEvent {
  tick: number;
  pos: Vec3;
}

export interface ProjectileEvent {
  tick: number;
  typeId: string;
  pos: Vec3;
  vel: Vec3;
}

export interface ItemDropEvent {
  tick: number;
  itemId: string;
  count: number;
  pos: Vec3;
  vel: Vec3;
}

export interface ItemUseEvent {
  tick: number;
  kind: "start" | "stop" | "release" | "use";
  item?: SerializedItem;
}

export interface MobSnapshot {
  id: string;
  typeId: string;
  pos: Vec3;
  rot: Vec2;
  nameTag?: string;
  isBaby?: boolean;
  color?: number;
  variant?: number;
  isSheared?: boolean;
  equipment?: EquipmentSnapshot;
}

export interface PlayerFlags {
  isSneaking: boolean;
  isSprinting: boolean;
  isSwimming: boolean;
  isFlying?: boolean;
  isRiding?: boolean;
  isGliding?: boolean;
  isOnGround?: boolean;
  isOnFire: boolean;
  actionState?: number;
  isHurt?: boolean;
  isUsingItem?: boolean;
}

export interface MocapFrame {
  pos: Vec3;
  rot: Vec2;
  velocity?: Vec3;
  bodyYaw?: number;
  headYawOffset?: number;
  yawDelta?: number;
  strafe?: number;
  landImpact?: number;
  idleTick?: number;
  limbSwing: number;
  limbSwingAmount: number;
  swingProgress: number;
  flags: PlayerFlags;
  equipment: EquipmentSnapshot;
  mobs?: MobSnapshot[];
}

export interface ExplosionEvent {
  tick: number;
  pos: Vec3;
}

export interface MocapRecording {
  name: string;
  dimensionId: string;
  isStudioClip?: boolean;
  actorName?: string;
  skinId?: number;
  isSlim?: boolean;
  capeId?: number;
  holdFinalPose?: boolean;
  frames: MocapFrame[];
  blockChanges: BlockChange[];
  explosions?: ExplosionEvent[];
  blockHits?: BlockHitEvent[];
  mobHits?: MobHitEvent[];
  mobDeaths?: MobDeathEvent[];
  critHits?: CritHitEvent[];
  projectiles?: ProjectileEvent[];
  itemDrops?: ItemDropEvent[];
  itemUseEvents?: ItemUseEvent[];
  attackTicks?: number[];
}

export interface MocapTrack {
  recordingName: string;
  startDelayTicks: number;
  offset: Vec3;
  actorName: string;
  skinId: number;
  isSlim?: boolean;
  capeId?: number;
  holdFinalPose?: boolean;
  hidden?: boolean;
}

export interface MocapScene {
  name: string;
  tracks: MocapTrack[];
}
