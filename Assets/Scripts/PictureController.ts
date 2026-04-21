import {SIK} from "SpectaclesInteractionKit.lspkg/SIK"

@component
export class PictureController extends BaseScriptComponent {
  @input scannerPrefab: ObjectPrefab

  private isEditor = global.deviceInfoSystem.isEditor()
  private rightHand = SIK.HandInputData.getHand("right")

  private rightDown = false
  /** Editor: only one scanner instance so pinch-to-crop does not spawn a fresh prefab (losing dish/caption state). */
  private hasInstantiatedScanner = false

  onAwake() {
    if (this.isEditor) {
      this.rightHand.onPinchUp.add(this.rightPinchUp)
      this.rightHand.onPinchDown.add(this.rightPinchDown)
      this.createEvent("TouchStartEvent").bind(this.editorTest.bind(this))
    } else {
      // Device: spawn scanner once so the right hand is only used by PictureBehavior (crop),
      // not competing with a second pinch subscription on this controller.
      const obj = this.getSceneObject()
      if (obj.getChildrenCount() > 0) {
        obj.getChild(0).destroy()
      }
      this.createScanner()
    }
  }

  editorTest() {
    print("Creating Editor Scanner...")
    this.ensureScanner()
  }

  private rightPinchDown = () => {
    print("[PictureController] Right pinch down")
    if (this.rightDown) return
    this.rightDown = true
    this.ensureScanner()
  }

  private rightPinchUp = () => {
    print("[PictureController] Right pinch up")
    this.rightDown = false
  }

  private ensureScanner() {
    if (this.hasInstantiatedScanner) return
    this.createScanner()
  }

  createScanner() {
    this.scannerPrefab.instantiate(this.getSceneObject())
    this.hasInstantiatedScanner = true
  }
}
