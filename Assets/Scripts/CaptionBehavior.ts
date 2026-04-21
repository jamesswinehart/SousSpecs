import {SIK} from "SpectaclesInteractionKit.lspkg/SIK"
import animate, {CancelSet} from "SpectaclesInteractionKit.lspkg/Utils/animate"

const AUTO_HIDE_SECONDS = 7
const FADE_OUT_SECONDS = 0.33

@component
export class CaptionBehavior extends BaseScriptComponent {
  @input captionText: Text
  @input scaleObj: SceneObject

  private trans: Transform
  private scaleTrans: Transform
  private startPos: vec3

  private scaleCancel: CancelSet = new CancelSet()
  /** Bump on each openCaption so old DelayedCallbackEvent callbacks no-op. Never removeEvent(DelayedCallback) — it can crash Lens Studio. */
  private autoHideGeneration = 0

  private autoHideDeadlineSeconds: number = -1
  private currentText: string = ""
  private currentPos: vec3 = vec3.zero()
  private currentRot: quat = quat.quatIdentity()

  onAwake() {
    this.trans = this.getSceneObject().getTransform()
    this.scaleTrans = this.scaleObj.getTransform()
    this.scaleTrans.setLocalScale(vec3.zero())
  }

  private hideCaption() {
    if (this.scaleCancel) this.scaleCancel.cancel()
    const startScale = this.scaleTrans.getLocalScale()
    animate({
      easing: "ease-in-out-cubic",
      duration: FADE_OUT_SECONDS,
      update: (t: number) => {
        this.scaleTrans.setLocalScale(vec3.lerp(startScale, vec3.zero(), t))
      },
      ended: () => {
        this.scaleTrans.setLocalScale(vec3.zero())
      },
      cancelSet: this.scaleCancel
    })
  }

  /**
   * Cancels the pending auto-hide from the last `openCaption` (e.g. user started a new crop).
   * Same idea as invalidating a delayed callback without `removeEvent`.
   */
  cancelPendingAutoHide() {
    this.autoHideGeneration++
    this.autoHideDeadlineSeconds = -1
  }

  hideNow() {
    this.autoHideGeneration++
    this.autoHideDeadlineSeconds = -1
    if (this.scaleCancel) this.scaleCancel.cancel()
    this.scaleTrans.setLocalScale(vec3.zero())
  }

  pauseAutoHide() {
    // Invalidate the pending timer — it will no-op when it fires
    this.autoHideGeneration++
  }

  resumeAutoHide(remainingSeconds: number) {
    if (remainingSeconds <= 0) {
      this.hideCaption()
      return
    }
    const gen = this.autoHideGeneration
    const hideEvent = this.createEvent("DelayedCallbackEvent")
    hideEvent.bind(() => {
      if (gen !== this.autoHideGeneration) return
      this.hideCaption()
    })
    hideEvent.reset(remainingSeconds)
  }

  getAutoHideDeadline(): number {
    return this.autoHideDeadlineSeconds
  }

  openCaption(text: string, pos: vec3, rot: quat) {
    this.autoHideGeneration++

    this.startPos = pos
    this.currentText = text
    this.currentPos = pos
    this.currentRot = rot
    this.captionText.text = text
    this.trans.setWorldPosition(pos)
    this.trans.setWorldRotation(rot)
    this.trans.setWorldScale(vec3.one().uniformScale(0.5))
    //animate in caption
    if (this.scaleCancel) this.scaleCancel.cancel()
    animate({
      easing: "ease-out-elastic",
      duration: 1,
      update: (t: number) => {
        this.scaleTrans.setLocalScale(vec3.lerp(vec3.zero(), vec3.one().uniformScale(1.67), t))
      },
      ended: null,
      cancelSet: this.scaleCancel
    })

    // Auto-hide after 7 seconds (stale timers self-ignore via generation).
    this.autoHideDeadlineSeconds = getTime() + AUTO_HIDE_SECONDS
    const gen = this.autoHideGeneration
    const hideEvent = this.createEvent("DelayedCallbackEvent")
    hideEvent.bind(() => {
      if (gen !== this.autoHideGeneration) return
      this.hideCaption()
    })
    hideEvent.reset(AUTO_HIDE_SECONDS)
  }
}
