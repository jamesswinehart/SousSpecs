import {PinchButton} from "SpectaclesInteractionKit.lspkg/Components/UI/PinchButton/PinchButton"
import {InteractableManipulation} from "SpectaclesInteractionKit.lspkg/Components/Interaction/InteractableManipulation/InteractableManipulation"
import animate, {CancelSet} from "SpectaclesInteractionKit.lspkg/Utils/animate"

const SNAP_DURATION = 0.25

@component
export class SavedCardBehavior extends BaseScriptComponent {
  @input tileObj: SceneObject
  @input textObj: SceneObject
  @input dishImageObj: SceneObject
  @input dishImageMaterial: Material
  @input dismissButton: SceneObject

  private tileText: Text
  private manipulation: InteractableManipulation
  private snapCancel: CancelSet = new CancelSet()
  private scaleAnimCancel: CancelSet = new CancelSet()
  private _isOccupied = false
  private _stackPosition: vec3 = vec3.zero()
  private _stackRotation: quat = quat.quatIdentity()
  private onDismissCallback: (() => void) | null = null
  private tileBaseScale: vec3 = vec3.one()
  private dismissButtonBaseScale: vec3 = vec3.one()

  get isOccupied(): boolean {
    return this._isOccupied
  }

  onAwake() {
    this.tileText = this.textObj.getComponent("Text")
    this.manipulation = this.tileObj.getComponent(InteractableManipulation.getTypeName())
    this.tileBaseScale = this.tileObj.getTransform().getLocalScale()
    if (this.dismissButton) {
      this.dismissButtonBaseScale = this.dismissButton.getTransform().getLocalScale()
    }

    // Hook dismiss button — deferred so PinchButton has time to awake
    const hookDismiss = this.createEvent("DelayedCallbackEvent")
    hookDismiss.bind(() => {
      const pinchButton = this.dismissButton.getComponent(PinchButton.getTypeName())
      if (pinchButton) {
        pinchButton.onButtonPinched.add(() => this.dismiss())
        print("[SavedCardBehavior] Dismiss button hooked")
      } else {
        print("[SavedCardBehavior] PinchButton not found on dismissButton")
      }
    })
    hookDismiss.reset(0.1)

    // Hook manipulation release to snap back to stack position
    if (this.manipulation) {
      this.manipulation.onManipulationEnd.add(() => this.snapToStackPosition())
    } else {
      print("[SavedCardBehavior] InteractableManipulation not found on tileObj")
    }

    this.resetSlot()
  }

  setOnDismiss(callback: () => void) {
    this.onDismissCallback = callback
  }

  resetSlot() {
    this._isOccupied = false
    this._stackPosition = vec3.zero()
    this.snapCancel.cancel()
    this.scaleAnimCancel.cancel()
    if (this.tileText) {
      this.tileText.text = ""
    }
    if (this.dishImageObj) {
      this.dishImageObj.enabled = false
    }
    if (this.tileObj) {
      this.tileObj.getTransform().setLocalScale(this.tileBaseScale)
    }
    this.getSceneObject().enabled = false
  }

  populate(text: string, dishTexture: Texture | null, stackPosition: vec3, stackRotation?: quat) {
    this._stackPosition = stackPosition
    if (stackRotation) this._stackRotation = stackRotation
    this._isOccupied = true

    // Set text
    if (this.tileText) {
      this.tileText.text = text
    }

    // Set dish image texture
    print("[SavedCardBehavior] dishImageObj name: " + (this.dishImageObj ? this.dishImageObj.name : "NULL"))
    if (dishTexture && this.dishImageObj) {
      const imageComp = this.dishImageObj.getComponent("Image")
      const renderMesh = this.dishImageObj.getComponent("RenderMeshVisual")
      if (imageComp) {
        const mat = (this.dishImageMaterial ?? imageComp.mainMaterial).clone()
        mat.mainPass.baseTex = dishTexture
        imageComp.mainMaterial = mat
        this.dishImageObj.enabled = true
        print("[SavedCardBehavior] Dish texture applied via Image component")
      } else if (renderMesh) {
        const mat = (this.dishImageMaterial ?? renderMesh.mainMaterial).clone()
        mat.mainPass.baseTex = dishTexture
        renderMesh.mainMaterial = mat
        this.dishImageObj.enabled = true
        print("[SavedCardBehavior] Dish texture applied via RenderMeshVisual component")
      } else {
        print("[SavedCardBehavior] WARNING: dishImageObj has no Image or RenderMeshVisual component — texture not applied")
      }
    } else if (this.dishImageObj) {
      this.dishImageObj.enabled = false
      print("[SavedCardBehavior] No dish texture — dishImageObj disabled")
    } else {
      print("[SavedCardBehavior] WARNING: dishImageObj not set in inspector")
    }

    // Ensure visual children are active before revealing slot root.
    if (this.tileObj) this.tileObj.enabled = true
    if (this.textObj) this.textObj.enabled = true
    if (this.dismissButton) this.dismissButton.enabled = true

    // Snap to stack transform immediately
    this.getSceneObject().getTransform().setWorldPosition(stackPosition)
    this.getSceneObject().getTransform().setWorldRotation(this._stackRotation)
    this.tileObj.getTransform().setWorldPosition(stackPosition)
    this.tileObj.getTransform().setWorldRotation(this._stackRotation)
    this.getSceneObject().enabled = true
    print("[SavedCardBehavior] Populated card at world pos: " + stackPosition)

    // Animate in
    const trans = this.tileObj.getTransform()
    const baseScale = this.tileBaseScale
    trans.setLocalScale(vec3.zero())
    this.scaleAnimCancel.cancel()
    animate({
      easing: "ease-out-back",
      duration: 0.28,
      update: (t: number) => {
        trans.setLocalScale(vec3.lerp(vec3.zero(), baseScale, t))
      },
      ended: () => {
        trans.setLocalScale(baseScale)
      },
      cancelSet: this.scaleAnimCancel
    })
  }

  updateStackPosition(newPosition: vec3, newRotation?: quat) {
    this._stackPosition = newPosition
    if (newRotation) this._stackRotation = newRotation
    this.snapToStackPosition()
  }

  private headLockLoggedOnce = false

  setHeadLockedTransform(pos: vec3, rot: quat) {
    this.snapCancel.cancel()
    const rootTrans = this.getSceneObject().getTransform()
    const tileTrans = this.tileObj.getTransform()
    rootTrans.setWorldPosition(pos)
    rootTrans.setWorldRotation(rot)
    tileTrans.setWorldPosition(pos)
    tileTrans.setWorldRotation(rot)
    if (!this.headLockLoggedOnce) {
      this.headLockLoggedOnce = true
      const s = tileTrans.getLocalScale()
      print("[SavedCardBehavior] setHeadLockedTransform — pos: (" + pos.x.toFixed(1) + "," + pos.y.toFixed(1) + "," + pos.z.toFixed(1) + ") tileScale: (" + s.x.toFixed(2) + "," + s.y.toFixed(2) + "," + s.z.toFixed(2) + ") enabled: " + this.getSceneObject().enabled)
    }
  }

  private snapToStackPosition() {
    if (this.snapCancel) this.snapCancel.cancel()
    const trans = this.tileObj.getTransform()
    const startPos = trans.getWorldPosition()
    const targetPos = this._stackPosition

    animate({
      easing: "ease-in-out-cubic",
      duration: SNAP_DURATION,
      update: (t: number) => {
        trans.setWorldPosition(vec3.lerp(startPos, targetPos, t))
      },
      ended: () => {
        trans.setWorldPosition(targetPos)
        trans.setWorldRotation(this._stackRotation)
        this.getSceneObject().getTransform().setWorldPosition(targetPos)
        this.getSceneObject().getTransform().setWorldRotation(this._stackRotation)
      },
      cancelSet: this.snapCancel
    })
  }

  dismissCard() {
    this.setDismissProgress(0)
    this.dismiss()
  }

  setDismissProgress(t: number) {
    if (!this.dismissButton) return
    const scale = this.dismissButtonBaseScale.uniformScale(1 + t * 1.0)
    this.dismissButton.getTransform().setLocalScale(scale)
  }

  private dismiss() {
    if (!this._isOccupied) return
    this._isOccupied = false

    this.snapCancel.cancel()
    this.scaleAnimCancel.cancel()
    const trans = this.tileObj.getTransform()
    const startScale = trans.getLocalScale()

    animate({
      easing: "ease-in-out-cubic",
      duration: 0.2,
      update: (t: number) => {
        trans.setLocalScale(vec3.lerp(startScale, vec3.zero(), t))
      },
      ended: () => {
        trans.setLocalScale(vec3.zero())
        this.getSceneObject().enabled = false
        if (this.onDismissCallback) this.onDismissCallback()
      },
      cancelSet: this.scaleAnimCancel
    })
  }
}