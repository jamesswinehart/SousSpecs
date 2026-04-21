import {SIK} from "SpectaclesInteractionKit.lspkg/SIK"
import animate, {CancelSet} from "SpectaclesInteractionKit.lspkg/Utils/animate"

const CARD_VERTICAL_SPACING = 6
const MAX_CARDS = 4
const INIT_RETRY_DELAY_SECONDS = 0.1
const INIT_MAX_RETRIES = 20

@component
export class SavedCardManager extends BaseScriptComponent {
  @input savedCards: SceneObject[]
  @input cameraObj: SceneObject

  private readonly HEAD_LOCK_DISTANCE = 70
  private readonly HEAD_LOCK_RIGHT = 0
  private readonly HEAD_LOCK_TOP = 18
  private readonly HEAD_LOCK_SPACING = 8

  @input debugTextObj: SceneObject

  private leftHand = SIK.HandInputData.getHand("left")
  private leftPinchDownTime: number = -1
  private lastLeftPinchUpTime: number = -1
  private readonly HOLD_DISMISS_SECONDS = 0.5
  private readonly DOUBLE_TAP_WINDOW = 0.25
  private readonly MAX_TAP_DURATION = 0.2
  private debugTextVisible = true
  private debugTextBaseScale: vec3 = vec3.one()
  private debugTextAnimCancel: CancelSet = new CancelSet()
  private cardBehaviors: any[] = []
  private slotObjects: SceneObject[] = []
  private slotOccupied: boolean[] = []
  private isConfigured = false
  private initRetriesRemaining = INIT_MAX_RETRIES

  onAwake() {
    this.initializeSlotsWithRetry()
    this.createEvent("UpdateEvent").bind(this.updateHeadLockedCards.bind(this))
    this.leftHand.onPinchDown.add(this.onLeftPinchDown)
    this.leftHand.onPinchUp.add(this.onLeftPinchUp)
    if (this.debugTextObj) {
      this.debugTextBaseScale = this.debugTextObj.getTransform().getLocalScale()
    }
  }

  private toggleDebugText() {
    this.debugTextVisible = !this.debugTextVisible
    const trans = this.debugTextObj.getTransform()
    const fromScale = trans.getLocalScale()
    const toScale = this.debugTextVisible ? this.debugTextBaseScale : vec3.zero()

    if (this.debugTextVisible) this.debugTextObj.enabled = true
    this.debugTextAnimCancel.cancel()
    animate({
      easing: "ease-in-out-cubic",
      duration: 0.35,
      update: (t: number) => {
        trans.setLocalScale(vec3.lerp(fromScale, toScale, t))
      },
      ended: () => {
        trans.setLocalScale(toScale)
        if (!this.debugTextVisible) this.debugTextObj.enabled = false
      },
      cancelSet: this.debugTextAnimCancel
    })
  }

  private onLeftPinchDown = () => {
    const now = getTime()
    if (this.lastLeftPinchUpTime >= 0 && now - this.lastLeftPinchUpTime < this.DOUBLE_TAP_WINDOW) {
      this.lastLeftPinchUpTime = -1
      if (this.debugTextObj) {
        this.toggleDebugText()
        return
      }
    }
    this.leftPinchDownTime = now
  }

  private onLeftPinchUp = () => {
    const upTime = getTime()
    const tapDuration = this.leftPinchDownTime >= 0 ? upTime - this.leftPinchDownTime : 999
    this.lastLeftPinchUpTime = tapDuration <= this.MAX_TAP_DURATION ? upTime : -1

    if (this.leftPinchDownTime < 0) return
    const held = upTime - this.leftPinchDownTime
    this.leftPinchDownTime = -1
    this.setLastOccupiedDismissProgress(0)
    if (held >= this.HOLD_DISMISS_SECONDS) {
      for (let i = this.cardBehaviors.length - 1; i >= 0; i--) {
        if (this.slotOccupied[i]) {
          this.cardBehaviors[i].dismissCard()
          return
        }
      }
    }
  }

  private setLastOccupiedDismissProgress(t: number) {
    for (let i = this.cardBehaviors.length - 1; i >= 0; i--) {
      if (this.slotOccupied[i]) {
        this.cardBehaviors[i].setDismissProgress(t)
        return
      }
    }
  }

  private updateHeadLockedCards() {
    if (!this.isConfigured || !this.cameraObj) return
    const camTrans = this.cameraObj.getTransform()
    const camPos = camTrans.getWorldPosition()
    const camForward = camTrans.forward
    const camRight = camTrans.right
    const camUp = camTrans.up
    const cardRot = camTrans.getWorldRotation()

    if (this.leftPinchDownTime >= 0) {
      const t = Math.min((getTime() - this.leftPinchDownTime) / this.HOLD_DISMISS_SECONDS, 1)
      this.setLastOccupiedDismissProgress(t)
    }

    let stackIndex = 0
    for (let i = 0; i < this.cardBehaviors.length; i++) {
      if (this.slotOccupied[i]) {
        const pos = camPos
          .add(camForward.uniformScale(-this.HEAD_LOCK_DISTANCE))
          .add(camRight.uniformScale(this.HEAD_LOCK_RIGHT))
          .add(camUp.uniformScale(this.HEAD_LOCK_TOP - stackIndex * this.HEAD_LOCK_SPACING))
        this.cardBehaviors[i].setHeadLockedTransform(pos, cardRot)
        stackIndex++
      }
    }
  }

  private findBehaviorInSubtree(root: SceneObject): any | null {
    const queue: SceneObject[] = [root]
    while (queue.length > 0) {
      const obj = queue.shift()
      if (!obj) continue

      const comps = [
        ...obj.getComponents("Component.ScriptComponent"),
        ...obj.getComponents("Component")
      ]
      for (const comp of comps) {
        const adapter = this.makeBehaviorAdapter(comp as any)
        if (adapter) {
          return adapter
        }
      }

      for (let i = 0; i < obj.getChildrenCount(); i++) {
        queue.push(obj.getChild(i))
      }
    }
    return null
  }

  private makeBehaviorAdapter(component: any): any | null {
    const direct = component as any
    const api = component ? component.api : null

    const populate = direct && typeof direct.populate === "function" ? direct.populate.bind(direct) : null
    const setOnDismiss =
      direct && typeof direct.setOnDismiss === "function" ? direct.setOnDismiss.bind(direct) : null
    const updateStackPosition =
      direct && typeof direct.updateStackPosition === "function"
        ? direct.updateStackPosition.bind(direct)
        : null
    const resetSlot = direct && typeof direct.resetSlot === "function" ? direct.resetSlot.bind(direct) : null
    const dismissCard = direct && typeof direct.dismissCard === "function" ? direct.dismissCard.bind(direct) : null
    const setDismissProgress = direct && typeof direct.setDismissProgress === "function" ? direct.setDismissProgress.bind(direct) : null
    const setHeadLockedTransform =
      direct && typeof direct.setHeadLockedTransform === "function"
        ? direct.setHeadLockedTransform.bind(direct)
        : null

    const apiPopulate = api && typeof api.populate === "function" ? api.populate.bind(api) : null
    const apiSetOnDismiss = api && typeof api.setOnDismiss === "function" ? api.setOnDismiss.bind(api) : null
    const apiUpdateStackPosition =
      api && typeof api.updateStackPosition === "function" ? api.updateStackPosition.bind(api) : null
    const apiResetSlot = api && typeof api.resetSlot === "function" ? api.resetSlot.bind(api) : null
    const apiDismissCard = api && typeof api.dismissCard === "function" ? api.dismissCard.bind(api) : null
    const apiSetDismissProgress = api && typeof api.setDismissProgress === "function" ? api.setDismissProgress.bind(api) : null
    const apiSetHeadLockedTransform =
      api && typeof api.setHeadLockedTransform === "function" ? api.setHeadLockedTransform.bind(api) : null

    const resolvedPopulate = populate ?? apiPopulate
    const resolvedSetOnDismiss = setOnDismiss ?? apiSetOnDismiss
    const resolvedUpdateStackPosition = updateStackPosition ?? apiUpdateStackPosition
    const resolvedSetHeadLockedTransform = setHeadLockedTransform ?? apiSetHeadLockedTransform

    if (!resolvedPopulate || !resolvedSetOnDismiss || !resolvedUpdateStackPosition) {
      return null
    }

    return {
      populate: resolvedPopulate,
      setOnDismiss: resolvedSetOnDismiss,
      updateStackPosition: resolvedUpdateStackPosition,
      resetSlot: resetSlot ?? apiResetSlot,
      dismissCard: dismissCard ?? apiDismissCard ?? (() => {}),
      setDismissProgress: setDismissProgress ?? apiSetDismissProgress ?? (() => {}),
      setHeadLockedTransform: resolvedSetHeadLockedTransform ?? (() => {})
    }
  }

  private initializeSlotsWithRetry() {
    const ok = this.tryInitializeSlots()
    if (ok) return

    this.initRetriesRemaining--
    if (this.initRetriesRemaining <= 0) {
      print("[SavedCardManager] CONFIG ERROR: failed to initialize all slots after retries")
      return
    }

    const retryEvent = this.createEvent("DelayedCallbackEvent")
    retryEvent.bind(() => this.initializeSlotsWithRetry())
    retryEvent.reset(INIT_RETRY_DELAY_SECONDS)
  }

  private tryInitializeSlots(): boolean {
    this.cardBehaviors = []
    this.slotObjects = []
    this.slotOccupied = []
    this.isConfigured = false

    const configuredCards = (this.savedCards ?? []).filter(cardObj => !!cardObj)
    if (configuredCards.length !== MAX_CARDS) {
      print(
        "[SavedCardManager] CONFIG ERROR: savedCards must contain exactly " +
          MAX_CARDS +
          " entries, got " +
          configuredCards.length
      )
      return false
    }

    for (let i = 0; i < configuredCards.length; i++) {
      const cardObj = configuredCards[i]
      const behavior = this.findBehaviorInSubtree(cardObj)

      if (!behavior) {
        print(
          "[SavedCardManager] Waiting for SavedCardBehavior on slot " +
            i +
            " ('" +
            cardObj.name +
            "'), retries left: " +
            this.initRetriesRemaining
        )
        return false
      }

      this.cardBehaviors.push(behavior)
      this.slotObjects.push(cardObj)
      this.slotOccupied.push(false)
      behavior.setOnDismiss(() => this.onCardDismissed(i))
      if ((behavior as any).resetSlot !== undefined) {
        behavior.resetSlot()
      }
    }

    this.isConfigured = true
    print("[SavedCardManager] Initialized slots: " + this.cardBehaviors.length)
    return true
  }

  trySaveCard(text: string, dishTexture: Texture | null): boolean {
    if (!this.isConfigured) {
      print("[SavedCardManager] Save blocked: manager not configured with 5 valid slots")
      return false
    }
    const occupancy = this.slotOccupied.map((occupied, i) => i + ":" + (occupied ? "1" : "0")).join(" ")
    print("[SavedCardManager] Slot occupancy before save: " + occupancy)
    // Find first unoccupied slot
    const slotIndex = this.slotOccupied.findIndex(occupied => !occupied)
    if (slotIndex === -1) {
      print("[SavedCardManager] All slots full, ignoring save")
      return false
    }

    const stackPosition = this.getStackPosition(slotIndex)
    const stackRotation = this.getStackRotation(slotIndex)
    this.cardBehaviors[slotIndex].populate(text, dishTexture, stackPosition, stackRotation)
    this.slotOccupied[slotIndex] = true
    print("[SavedCardManager] Card saved to slot " + slotIndex)
    return true
  }

  private onCardDismissed(slotIndex: number) {
    if (slotIndex >= 0 && slotIndex < this.slotOccupied.length) {
      this.slotOccupied[slotIndex] = false
    }
    // Head-lock update loop closes gaps automatically on next frame
  }

  private restackCards() {
    let stackIndex = 0
    for (let i = 0; i < this.cardBehaviors.length; i++) {
      if (this.slotOccupied[i]) {
        this.cardBehaviors[i].updateStackPosition(
          this.getStackPosition(stackIndex),
          this.getStackRotation(stackIndex)
        )
        stackIndex++
      }
    }
  }

  private getStackPosition(index: number): vec3 {
    const slotObj = this.slotObjects[index]
    if (slotObj) {
      return slotObj.getTransform().getWorldPosition()
    }
    const anchorTrans = this.getSceneObject().getTransform()
    const anchorPos = anchorTrans.getWorldPosition()
    const anchorDown = anchorTrans.up.uniformScale(-1)
    return anchorPos.add(anchorDown.uniformScale(index * CARD_VERTICAL_SPACING))
  }

  private getStackRotation(index: number): quat {
    const slotObj = this.slotObjects[index]
    if (slotObj) {
      return slotObj.getTransform().getWorldRotation()
    }
    return this.getSceneObject().getTransform().getWorldRotation()
  }
}