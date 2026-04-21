import {SIK} from "SpectaclesInteractionKit.lspkg/SIK"
import animate, {CancelSet} from "SpectaclesInteractionKit.lspkg/Utils/animate"
import {Promisfy} from "RemoteServiceGateway.lspkg/Utils/Promisfy"
import {CaptionBehavior} from "./CaptionBehavior"
import {ChatGPT} from "./ChatGPT"
import {CropRegion} from "./CropRegion"

const BOX_MIN_SIZE = 2 //min size in cm for image capture
const AUTO_HIDE_SECONDS = 7
const FADE_OUT_SECONDS = 0.33
const MAX_JSON_RETRIES = 1
const GENERIC_CAPTION_ERROR = "Sorry, Sous Specs could not read that menu item. Please try again."
const HOLD_PINCH_TOGGLE_SECONDS = 0.45

@component
export class PictureBehavior extends BaseScriptComponent {
  @input circleObjs: SceneObject[]
  @input editorCamObj: SceneObject
  @input picAnchorObj: SceneObject
  @input loadingObj: SceneObject
  @input captureRendMesh: RenderMeshVisual
  @input screenCropTexture: Texture
  @input cropRegion: CropRegion
  @input chatGPT: ChatGPT
  @input caption: CaptionBehavior
  @input dishImageObjName: string = "DishImage"
  @input dishImageMaterial: Material
  @input enableDishImageFromUrl: boolean = true
  @input emptyPlateImageSearchQuery: string = "empty plate"
  @input dishImageEnlargedScaleMultiplier: number = 3
  @input enableHoldPinchEnlarge: boolean = true
  @input savedCardManagerObj: SceneObject

  private isEditor = global.deviceInfoSystem.isEditor()

  private camTrans: Transform
  private loadingTrans: Transform

  private circleTrans: Transform[]

  private rightHand = SIK.HandInputData.getHand("right")

  private picAnchorTrans = null

  private rightDown = false
  private cropStartWorld: vec3 | null = null
  private rotMat = new mat3()

  private updateEvent = null
  private autoHideCropEvent: any = null
  private cropFadeCancel: CancelSet = new CancelSet()
  private dishImageAnimCancel: CancelSet = new CancelSet()
  private dishImageObj: SceneObject | null = null
  private dishImageBaseScale: vec3 | null = null
  private remoteMediaModule = require("LensStudio:RemoteMediaModule") as RemoteMediaModule
  private internetModule = require("LensStudio:InternetModule") as InternetModule
  private latestDishImageRequestId = 0
  private isProcessing = false
  private dishImageUrlCache: {[key: string]: string} = {}
  private dishTextureCache: {[key: string]: Texture} = {}
  private failedDishImageUrlByQueryKey: {[key: string]: string} = {}
  private lastDishQueryKey: string = ""
  private dishQueryAttemptByKey: {[key: string]: number} = {}
  private hasVisibleDishTexture = false
  private autoHideDeadlineSeconds: number = -1
  private pausedAutoHideRemainingSeconds: number = -1
  private pausedCaptionRemainingSeconds: number = -1
  private pinchDownTimeSeconds: number = -1
  private lastPinchUpTime: number = -1
  private lastPinchDownTime2: number = -1
  private readonly DOUBLE_TAP_WINDOW = 0.25
  private readonly MAX_TAP_DURATION = 0.2
  private canStartNewCrop = true
  private holdOnlyThisPinch = false
  private holdTriggeredThisPinch = false
  private isDishImageEnlarged = false

  private currentDishTexture: Texture | null = null
  private currentCaptionText: string = ""
  private savedCardManagerComponent: any = null

  onAwake() {
    this.loadingObj.enabled = false
    this.loadingTrans = this.loadingObj.getTransform()
    this.captureRendMesh.mainMaterial = this.captureRendMesh.mainMaterial.clone()
    this.dishImageObj = this.findSceneObjectByName(this.getSceneObject(), this.dishImageObjName)
    if (this.savedCardManagerObj) {
      const comps = this.savedCardManagerObj.getComponents("Component")
      for (const comp of comps) {
        if ((comp as any).trySaveCard !== undefined) {
          this.savedCardManagerComponent = comp
          break
        }
      }
    }
    if (this.dishImageObj) {
      this.dishImageBaseScale = this.dishImageObj.getTransform().getLocalScale()
      this.dishImageObj.getTransform().setLocalScale(vec3.zero())
      this.dishImageObj.enabled = false
    } else {
      print("Dish image object not found under scanner: " + this.dishImageObjName)
    }

    this.camTrans = this.editorCamObj.getTransform()
    this.picAnchorTrans = this.picAnchorObj.getTransform()
    this.circleTrans = this.circleObjs.map((obj) => obj.getTransform())

    this.rightHand.onPinchUp.add(this.rightPinchUp)
    this.rightHand.onPinchDown.add(this.rightPinchDown)

    if (this.isEditor) {
      const trans = this.getSceneObject().getTransform()
      trans.setWorldPosition(this.camTrans.getWorldPosition().add(this.camTrans.forward.uniformScale(-60)))
      trans.setWorldRotation(quat.lookAt(this.camTrans.forward, vec3.up()))
      const delayedEvent = this.createEvent("DelayedCallbackEvent")
      delayedEvent.bind(() => {
        this.loadingObj.enabled = true
        this.cropRegion.enabled = false
        this.captureRendMesh.mainPass.captureImage = ProceduralTextureProvider.createFromTexture(this.screenCropTexture)
        this.requestCaptionWithRetry(this.captureRendMesh.mainPass.captureImage, MAX_JSON_RETRIES)
      })
      delayedEvent.reset(0.1)
    } else {
      this.getSceneObject().getTransform().setWorldPosition(vec3.up().uniformScale(1000))
      this.updateEvent = this.createEvent("UpdateEvent")
      this.updateEvent.bind(this.update.bind(this))
    }
  }

  private rightPinchDown = () => {
    print("[PictureBehavior] Right pinch down")

    const now = getTime()
    this.lastPinchDownTime2 = now
    const captionVisible = !this.canStartNewCrop && (this.currentCaptionText ?? "").trim().length > 0

    if (captionVisible && this.lastPinchUpTime >= 0 && now - this.lastPinchUpTime < this.DOUBLE_TAP_WINDOW) {
      this.lastPinchUpTime = -1
      print("[PictureBehavior] Double-tap detected — saving card, hasTexture: " + (this.currentDishTexture != null))
      if (this.savedCardManagerComponent) {
        const saved = this.savedCardManagerComponent.trySaveCard(this.currentCaptionText, this.currentDishTexture)
        if (saved) {
          this.scheduleCropAutoHide(0)
          this.caption.hideNow()
          this.hideDishImage(true)
          this.canStartNewCrop = true
          this.clearCropPreviewInstant()
        } else {
          const errPos = this.camTrans.getWorldPosition().add(this.camTrans.forward.uniformScale(-60))
          const errRot = quat.lookAt(this.camTrans.forward, vec3.up())
          this.caption.openCaption("Saved items full — dismiss one to save more", errPos, errRot)
        }
      }
      return
    }

    if (this.isProcessing || this.rightDown) return

    this.holdOnlyThisPinch = false
    this.holdTriggeredThisPinch = false
    this.pinchDownTimeSeconds = now

    const dishVisible = !!this.dishImageObj && this.dishImageObj.enabled && this.hasVisibleDishTexture
    const interactionCardVisible = dishVisible || captionVisible

    if (interactionCardVisible) {
      this.rightDown = true
      this.holdOnlyThisPinch = true
      this.pauseCountdownTimers()
      print(
        "[PictureBehavior] Hold-only pinch armed (captionVisible=" +
          captionVisible +
          ", dishVisible=" +
          dishVisible +
          ")"
      )
      return
    }

    if (!this.canStartNewCrop) {
      print("[PictureBehavior] Crop ignored: scanner locked until current crop fades out")
      return
    }

    this.cropFadeCancel.cancel()
    this.hideDishImage(true)
    this.canStartNewCrop = true

    this.picAnchorObj.enabled = true
    for (const obj of this.circleObjs) obj.enabled = true

    this.rightDown = true
    this.cropStartWorld = this.rightHand.thumbTip.position
    this.cropRegion.enabled = true
    this.applyRectFromTopLeftAndBottomRight(this.cropStartWorld, this.cropStartWorld)
  }

  private rightPinchUp = () => {
    print("[PictureBehavior] Right pinch up")
    const upTime = getTime()
    const tapDuration = this.lastPinchDownTime2 >= 0 ? upTime - this.lastPinchDownTime2 : 999
    this.lastPinchUpTime = tapDuration <= this.MAX_TAP_DURATION ? upTime : -1
    if (!this.rightDown || this.isProcessing) return

    this.rightDown = false
    if (this.holdOnlyThisPinch) {
      this.holdOnlyThisPinch = false
      this.resumeCountdownTimers()
      if (this.holdTriggeredThisPinch && this.isDishImageEnlarged) {
        this.toggleDishImageEnlarged()
      }
      this.cropStartWorld = null
      this.clearCropPreviewInstant()
      print("[PictureBehavior] Hold-only pinch ended")
      return
    }

    if (this.cropStartWorld == null) return
    const endWorld = this.rightHand.thumbTip.position
    this.applyRectFromTopLeftAndBottomRight(this.cropStartWorld, endWorld)
    this.cropStartWorld = null
    this.processImage()
  }

  private loadCaption(displayText: string) {
    const topLeftCircle = this.circleTrans[0]
    const topRightCircle = this.circleTrans[1]
    if (!topLeftCircle || !topRightCircle) return

    const topCenterPos = topLeftCircle
      .getWorldPosition()
      .add(topRightCircle.getWorldPosition())
      .uniformScale(0.5)
    const captionPos = topCenterPos.add(this.picAnchorTrans.up.uniformScale(1))
    const captionRot = this.picAnchorTrans.getWorldRotation()
    this.caption.openCaption(displayText, captionPos, captionRot)
    this.scheduleCropAutoHide(AUTO_HIDE_SECONDS)
  }

  private hideDishImage(animated: boolean = false) {
    this.hideDishImagePlaceholder()
    if (!this.dishImageObj) return

    this.hasVisibleDishTexture = false
    this.currentDishTexture = null
    this.isDishImageEnlarged = false
    this.dishImageAnimCancel.cancel()

    const trans = this.dishImageObj.getTransform()
    const currentScale = trans.getLocalScale()

    if (!animated) {
      trans.setLocalScale(vec3.zero())
      this.dishImageObj.enabled = false
      return
    }

    animate({
      easing: "ease-in-out-cubic",
      duration: FADE_OUT_SECONDS,
      update: (t: number) => {
        trans.setLocalScale(vec3.lerp(currentScale, vec3.zero(), t))
      },
      ended: () => {
        trans.setLocalScale(vec3.zero())
        this.dishImageObj.enabled = false
      },
      cancelSet: this.dishImageAnimCancel
    })
  }

  private findSceneObjectByName(root: SceneObject, name: string): SceneObject | null {
    if (!name) return null
    if (root.name === name) return root
    for (let i = 0; i < root.getChildrenCount(); i++) {
      const child = root.getChild(i)
      const match = this.findSceneObjectByName(child, name)
      if (match) return match
    }
    return null
  }

  private showDishImagePlaceholder() {
    if (!this.dishImageObj) return
    const dishTrans = this.dishImageObj.getTransform()
    this.loadingObj.enabled = true
    this.loadingTrans.setWorldPosition(dishTrans.getWorldPosition())
    this.loadingTrans.setWorldRotation(dishTrans.getWorldRotation())
  }

  private hideDishImagePlaceholder() {
    if (this.loadingObj.enabled) {
      this.loadingObj.enabled = false
    }
  }

  private applyDishTexture(texture: Texture) {
    if (!this.dishImageObj) return
    const imageComp = this.dishImageObj.getComponent("Image")
    const renderMesh = this.dishImageObj.getComponent("RenderMeshVisual")
    if (imageComp) {
      if (this.dishImageMaterial) {
        const mat = this.dishImageMaterial.clone()
        mat.mainPass.baseTex = texture
        imageComp.mainMaterial = mat
      } else {
        imageComp.mainPass.baseTex = texture
      }
    } else if (renderMesh) {
      if (this.dishImageMaterial) {
        const mat = this.dishImageMaterial.clone()
        mat.mainPass.baseTex = texture
        renderMesh.mainMaterial = mat
      } else {
        renderMesh.mainPass.baseTex = texture
      }
    } else {
      print("DishImage needs an Image or RenderMeshVisual component: " + this.dishImageObj.name)
      return
    }
    this.hideDishImagePlaceholder()
    this.dishImageAnimCancel.cancel()
    this.hasVisibleDishTexture = true
    this.currentDishTexture = texture
    this.isDishImageEnlarged = false

    const trans = this.dishImageObj.getTransform()
    const baseScale = this.dishImageBaseScale ?? vec3.one()
    const startScale = baseScale.uniformScale(0.82)
    const overshootScale = baseScale.uniformScale(1.08)

    trans.setLocalScale(startScale)
    this.dishImageObj.enabled = true

    animate({
      easing: "ease-out-back",
      duration: 0.28,
      update: (t: number) => {
        if (t < 0.75) {
          const t1 = t / 0.75
          trans.setLocalScale(vec3.lerp(startScale, overshootScale, t1))
        } else {
          const t2 = (t - 0.75) / 0.25
          trans.setLocalScale(vec3.lerp(overshootScale, baseScale, t2))
        }
      },
      ended: () => {
        trans.setLocalScale(baseScale)
      },
      cancelSet: this.dishImageAnimCancel
    })

    print("Dish image loaded successfully.")
  }

  private emptyPlateSearchQuery(): string {
    const q = (this.emptyPlateImageSearchQuery ?? "").trim()
    return q.length > 0 ? q : "empty plate"
  }

  private scheduleCropAutoHide(delaySeconds: number) {
    if (this.autoHideCropEvent != null) {
      this.removeEvent(this.autoHideCropEvent)
      this.autoHideCropEvent = null
    }
    if (delaySeconds <= 0) {
      this.autoHideDeadlineSeconds = -1
      return
    }
    this.autoHideDeadlineSeconds = getTime() + delaySeconds
    const hideEvent = this.createEvent("DelayedCallbackEvent")
    hideEvent.bind(() => {
      this.cropRegion.enabled = false
      this.fadeOutCropSelection()
      this.autoHideCropEvent = null
      this.autoHideDeadlineSeconds = -1
    })
    hideEvent.reset(delaySeconds)
    this.autoHideCropEvent = hideEvent
  }

  private pauseCountdownTimers() {
    const now = getTime()
    this.pausedAutoHideRemainingSeconds = -1
    this.pausedCaptionRemainingSeconds = -1

    if (this.autoHideCropEvent != null && this.autoHideDeadlineSeconds > now) {
      this.pausedAutoHideRemainingSeconds = this.autoHideDeadlineSeconds - now
      this.removeEvent(this.autoHideCropEvent)
      this.autoHideCropEvent = null
      this.autoHideDeadlineSeconds = -1
    }

    const captionDeadline = this.caption.getAutoHideDeadline()
    if (captionDeadline > now) {
      this.pausedCaptionRemainingSeconds = captionDeadline - now
    }
    this.caption.pauseAutoHide()
  }

  private resumeCountdownTimers() {
    if (this.pausedAutoHideRemainingSeconds > 0) {
      this.scheduleCropAutoHide(this.pausedAutoHideRemainingSeconds)
    } else if (this.hasVisibleDishTexture) {
      this.scheduleCropAutoHide(AUTO_HIDE_SECONDS)
    }
    this.pausedAutoHideRemainingSeconds = -1

    if (this.pausedCaptionRemainingSeconds > 0) {
      this.caption.resumeAutoHide(this.pausedCaptionRemainingSeconds)
    }
    this.pausedCaptionRemainingSeconds = -1
  }

  private toggleDishImageEnlarged() {
    if (!this.dishImageObj) return
    const trans = this.dishImageObj.getTransform()
    const baseScale = this.dishImageBaseScale ?? vec3.one()
    const enlargedScale = baseScale.uniformScale(Math.max(1, this.dishImageEnlargedScaleMultiplier))
    const targetScale = this.isDishImageEnlarged ? baseScale : enlargedScale
    const startScale = trans.getLocalScale()
    this.isDishImageEnlarged = !this.isDishImageEnlarged

    this.dishImageAnimCancel.cancel()
    animate({
      easing: "ease-in-out-cubic",
      duration: 0.22,
      update: (t: number) => {
        trans.setLocalScale(vec3.lerp(startScale, targetScale, t))
      },
      ended: () => {
        trans.setLocalScale(targetScale)
      },
      cancelSet: this.dishImageAnimCancel
    })
  }

  private clearCropPreviewInstant() {
    this.cropRegion.enabled = false
    this.picAnchorObj.enabled = false
    for (const obj of this.circleObjs) obj.enabled = false
  }

  private normalizeDishQueryKey(query: string): string {
    const raw = (query ?? "").trim().toLowerCase()
    if (raw.length === 0) return ""
    let folded = raw
    try {
      folded = raw.normalize("NFD").replace(/[\u0300-\u036f]/g, "")
    } catch (e) {}
    return folded.replace(/[^a-z0-9]+/g, " ").trim()
  }

  private loadDishTextureFromRemoteUrl(
    imageUrl: string,
    onSuccess: (texture: Texture) => void,
    onFail: (reason: string) => void,
    redirectDepth: number = 0
  ) {
    const httpRequest = RemoteServiceHttpRequest.create()
    httpRequest.url = imageUrl
    httpRequest.method = RemoteServiceHttpRequest.HttpRequestMethod.Get
    httpRequest.setHeader(
      "User-Agent",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    )
    httpRequest.setHeader("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")

    Promisfy.InternetModule.performHttpRequest(this.internetModule, httpRequest)
      .then((httpResponse) => {
        const code = httpResponse.statusCode
        let locationHeader = ""
        try {
          locationHeader = httpResponse.getHeader("Location") ?? ""
        } catch (e) {
          locationHeader = ""
        }
        const redirectLocation = (locationHeader ?? "").trim()
        const isRedirect = code === 301 || code === 302 || code === 303 || code === 307 || code === 308
        if (isRedirect && redirectLocation.length > 0 && redirectDepth < 3) {
          print("Dish image redirect " + code + " -> " + redirectLocation)
          this.loadDishTextureFromRemoteUrl(redirectLocation, onSuccess, onFail, redirectDepth + 1)
          return
        }
        if (code === 301 && imageUrl.indexOf("http://") === 0 && redirectDepth < 3) {
          const httpsUrl = "https://" + imageUrl.substring("http://".length)
          print("Dish image HTTP 301, retrying with HTTPS: " + httpsUrl)
          this.loadDishTextureFromRemoteUrl(httpsUrl, onSuccess, onFail, redirectDepth + 1)
          return
        }
        if (code < 200 || code >= 300) {
          print("Dish image HTTP " + code + " — trying makeResourceFromUrl fallback")
          this.loadDishTextureViaMakeResourceFromUrl(imageUrl, onSuccess, onFail)
          return
        }
        this.remoteMediaModule.loadResourceAsImageTexture(
          httpResponse.asResource(),
          (texture) => onSuccess(texture),
          (err) => {
            print("RMM on HTTP resource failed, trying makeResourceFromUrl: " + err)
            this.loadDishTextureViaMakeResourceFromUrl(imageUrl, onSuccess, onFail)
          }
        )
      })
      .catch((e) => {
        print("Dish image HTTP fetch failed, trying makeResourceFromUrl: " + e)
        this.loadDishTextureViaMakeResourceFromUrl(imageUrl, onSuccess, onFail)
      })
  }

  private loadDishTextureViaMakeResourceFromUrl(
    imageUrl: string,
    onSuccess: (texture: Texture) => void,
    onFail: (reason: string) => void
  ) {
    try {
      const resource = this.internetModule.makeResourceFromUrl(imageUrl)
      this.remoteMediaModule.loadResourceAsImageTexture(
        resource,
        (texture) => onSuccess(texture),
        (err) => onFail(String(err))
      )
    } catch (e) {
      onFail(String(e))
    }
  }

  private showDishImageFromUrl(imageUrl: string, queryForCache?: string, requestId?: number, retryCount: number = 0) {
    if (!this.dishImageObj || !imageUrl) return

    const imageComp = this.dishImageObj.getComponent("Image")
    const renderMesh = this.dishImageObj.getComponent("RenderMeshVisual")
    if (!imageComp && !renderMesh) {
      print("DishImage needs an Image or RenderMeshVisual component: " + this.dishImageObj.name)
      return
    }

    print("Loading dish image from URL: " + imageUrl)

    const lowerUrl = imageUrl.toLowerCase()
    const looksLikeImage =
      lowerUrl.includes(".jpg") ||
      lowerUrl.includes(".jpeg") ||
      lowerUrl.includes(".png") ||
      lowerUrl.includes(".webp")

    if (!looksLikeImage) {
      print("Dish image URL does not look like a direct image: " + imageUrl)
      this.hideDishImage(true)
      return
    }

    const cachedTexture = this.dishTextureCache[imageUrl]
    if (cachedTexture) {
      print("Using cached dish image texture for URL: " + imageUrl)
      if (queryForCache) {
        const cacheKey = this.normalizeDishQueryKey(queryForCache)
        if (cacheKey) this.dishImageUrlCache[cacheKey] = imageUrl
      }
      this.applyDishTexture(cachedTexture)
      return
    }
    this.showDishImagePlaceholder()

    const onSuccess = (texture: Texture) => {
      if (!this.dishImageObj) return
      this.dishTextureCache[imageUrl] = texture
      if (queryForCache) {
        const cacheKey = this.normalizeDishQueryKey(queryForCache)
        if (cacheKey) {
          this.dishImageUrlCache[cacheKey] = imageUrl
          if (this.failedDishImageUrlByQueryKey[cacheKey] === imageUrl) {
            delete this.failedDishImageUrlByQueryKey[cacheKey]
          }
        }
      }
      this.applyDishTexture(texture)
    }
    const onFail = (reason: string) => {
      print("Failed to load dish image texture: " + reason)
      if (queryForCache) {
        const cacheKey = this.normalizeDishQueryKey(queryForCache)
        if (cacheKey && this.dishImageUrlCache[cacheKey] === imageUrl) {
          delete this.dishImageUrlCache[cacheKey]
        }
        if (cacheKey) this.failedDishImageUrlByQueryKey[cacheKey] = imageUrl
      }
      if (queryForCache && requestId != null && retryCount < 1) {
        print("Retrying dish image URL lookup for query after load failure: " + queryForCache)
        this.requestDishImageForQuery(queryForCache, requestId, true, retryCount + 1)
        return
      }
      this.hideDishImage(true)
    }

    this.loadDishTextureFromRemoteUrl(imageUrl, onSuccess, onFail)
  }

  private requestDishImageForQuery(query: string, requestId: number, forceRefresh: boolean = false, retryCount: number = 0) {
    const normalizedQuery = (query ?? "").trim()
    if (!normalizedQuery) {
      this.hideDishImage(true)
      return
    }
    const queryKey = this.normalizeDishQueryKey(normalizedQuery)
    const attempt = (this.dishQueryAttemptByKey[queryKey] ?? 0) + 1
    this.dishQueryAttemptByKey[queryKey] = attempt

    const cachedImageUrl = queryKey ? this.dishImageUrlCache[queryKey] : null
    if (!forceRefresh && cachedImageUrl) {
      print("Using cached dish image URL for query: " + normalizedQuery)
      if (requestId !== this.latestDishImageRequestId) return
      this.showDishImageFromUrl(cachedImageUrl, normalizedQuery, requestId, retryCount)
      return
    }
    if (forceRefresh) {
      print("Forcing fresh dish image lookup for query: " + normalizedQuery)
    }

    const searchQuery =
      forceRefresh && attempt > 1 ? normalizedQuery + " plated food photo angle " + attempt : normalizedQuery

    this.chatGPT.makeDishImageUrlRequest(searchQuery, (imageUrl) => {
      if (requestId !== this.latestDishImageRequestId) return
      if (imageUrl) {
        if (queryKey && this.failedDishImageUrlByQueryKey[queryKey] === imageUrl && retryCount >= 1) {
          print("Image API returned same failing URL again for query: " + normalizedQuery)
          this.hideDishImage(true)
          return
        }
        this.showDishImageFromUrl(imageUrl, normalizedQuery, requestId, retryCount)
      } else {
        print("No dish image URL returned for query: " + normalizedQuery)
        this.hideDishImage(true)
      }
    })
  }

  private requestCaptionWithRetry(imageTex: Texture, retriesRemaining: number) {
    this.isProcessing = true
    this.chatGPT.makeImageRequest(imageTex, (response) => {
      const parsedCaption = this.tryParseCaption(response)
      if (parsedCaption != null) {
        this.isProcessing = false
        this.loadingObj.enabled = false
        this.hideDishImagePlaceholder()
        this.loadCaption(parsedCaption.displayText)
        this.currentCaptionText = parsedCaption.displayText

        const requestId = ++this.latestDishImageRequestId
        const ingredient = parsedCaption.ingredient
        const isNoMenu = parsedCaption.displayText.trim().toLowerCase() === "no menu detected"

        if (!this.enableDishImageFromUrl) {
          this.hideDishImage(true)
        } else if (ingredient) {
          const ingredientKey = this.normalizeDishQueryKey(ingredient)
          const forceRefresh = ingredientKey.length > 0 && ingredientKey === this.lastDishQueryKey
          this.requestDishImageForQuery(ingredient, requestId, forceRefresh)
          this.lastDishQueryKey = ingredientKey
        } else if (isNoMenu) {
          const q = this.emptyPlateSearchQuery()
          this.requestDishImageForQuery(q, requestId)
        } else {
          this.hideDishImage(true)
        }
        return
      }

      if (retriesRemaining > 0) {
        print("Caption JSON invalid. Retrying image request once...")
        this.requestCaptionWithRetry(imageTex, retriesRemaining - 1)
        return
      }

      print("Caption JSON invalid after retry. Showing generic error.")
      this.isProcessing = false
      this.loadingObj.enabled = false
      this.hideDishImagePlaceholder()
      this.loadCaption(GENERIC_CAPTION_ERROR)

      if (this.enableDishImageFromUrl) {
        const requestId = ++this.latestDishImageRequestId
        const q = this.emptyPlateSearchQuery()
        this.requestDishImageForQuery(q, requestId)
      } else {
        this.hideDishImage(true)
      }
    })
  }

  private fadeOutCropSelection() {
    if (this.cropFadeCancel) this.cropFadeCancel.cancel()

    const startPicScale = this.picAnchorTrans.getLocalScale()
    const startCircleScales = this.circleTrans.map((trans) => trans.getLocalScale())
    const startPicPos = this.picAnchorTrans.getWorldPosition()
    const startCirclePositions = this.circleTrans.map((trans) => trans.getWorldPosition())
    const centerPos = startCirclePositions
      .reduce((sum, pos) => sum.add(pos), vec3.zero())
      .uniformScale(1 / startCirclePositions.length)

    animate({
      easing: "ease-in-out-cubic",
      duration: FADE_OUT_SECONDS,
      update: (t: number) => {
        this.picAnchorTrans.setWorldPosition(vec3.lerp(startPicPos, centerPos, t))
        this.picAnchorTrans.setLocalScale(vec3.lerp(startPicScale, vec3.zero(), t))
        for (let i = 0; i < this.circleTrans.length; i++) {
          const circleTrans = this.circleTrans[i]
          const startCirclePosition = startCirclePositions[i]
          const startCircleScale = startCircleScales[i]
          if (!circleTrans || !startCirclePosition || !startCircleScale) continue
          circleTrans.setWorldPosition(vec3.lerp(startCirclePosition, centerPos, t))
          circleTrans.setLocalScale(vec3.lerp(startCircleScale, vec3.zero(), t))
        }
      },
      ended: () => {
        this.picAnchorTrans.setWorldPosition(centerPos)
        this.picAnchorTrans.setLocalScale(vec3.zero())
        for (const trans of this.circleTrans) {
          trans.setWorldPosition(centerPos)
          trans.setLocalScale(vec3.zero())
        }
        this.picAnchorObj.enabled = false
        for (const obj of this.circleObjs) obj.enabled = false
        this.hideDishImage(true)
        this.canStartNewCrop = true
      },
      cancelSet: this.cropFadeCancel
    })
  }

  private tryParseCaption(text: string): {displayText: string; ingredient: string | null} | null {
    const trimmed = (text ?? "").trim()

    if (trimmed.length === 0) return null
    if (trimmed.toLowerCase() === "no menu detected") return {displayText: "No menu detected", ingredient: null}

    const firstBrace = trimmed.indexOf("{")
    const lastBrace = trimmed.lastIndexOf("}")
    const jsonCandidate =
      firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace ? trimmed.substring(firstBrace, lastBrace + 1) : trimmed

    const normalized = jsonCandidate.replace(/[\u201C\u201D]/g, '"').replace(/[\u2018\u2019]/g, "'")

    try {
      const parsed: any = JSON.parse(normalized)
      const ingredient = parsed?.Ingredient ?? parsed?.ingredient ?? ""
      const about = parsed?.about ?? parsed?.About ?? ""

      if (ingredient && about) return {displayText: ingredient + "\n" + about, ingredient}
      if (ingredient) return {displayText: "Ingredient: " + ingredient, ingredient}
      if (about) return {displayText: "About: " + about, ingredient: null}
    } catch (e) {}

    return null
  }

  private processImage() {
    if (this.getHeight() < BOX_MIN_SIZE || this.getWidth() < BOX_MIN_SIZE) {
      print("too small, resetting crop.")
      this.cropRegion.enabled = false
      this.cropStartWorld = null
      this.rightDown = false
      this.fadeOutCropSelection()
      return
    }

    if (this.screenCropTexture.getColorspace() == 3) {
      this.captureRendMesh.mainPass.captureImage = ProceduralTextureProvider.createFromTexture(this.screenCropTexture)
    }

    this.loadingObj.enabled = true
    this.cropRegion.enabled = false
    this.canStartNewCrop = false

    this.requestCaptionWithRetry(this.captureRendMesh.mainPass.captureImage, MAX_JSON_RETRIES)
  }

  localTopLeft() {
    const topLeftCircle = this.circleTrans[0]
    if (!topLeftCircle) return vec3.zero()
    return this.camTrans.getInvertedWorldTransform().multiplyPoint(topLeftCircle.getWorldPosition())
  }

  localBottomRight() {
    const bottomRightCircle = this.circleTrans[2]
    if (!bottomRightCircle) return vec3.zero()
    return this.camTrans.getInvertedWorldTransform().multiplyPoint(bottomRightCircle.getWorldPosition())
  }

  getWidth() {
    return Math.abs(this.localBottomRight().x - this.localTopLeft().x)
  }

  getHeight() {
    return Math.abs(this.localBottomRight().y - this.localTopLeft().y)
  }

  private applyRectFromTopLeftAndBottomRight(topLeftWorld: vec3, bottomRightWorld: vec3) {
    const topLeftCircle = this.circleTrans[0]
    const bottomRightCircle = this.circleTrans[2]
    if (!topLeftCircle || !bottomRightCircle) return

    topLeftCircle.setWorldPosition(topLeftWorld)
    bottomRightCircle.setWorldPosition(bottomRightWorld)
    const topLeftPos = topLeftCircle.getWorldPosition()
    const bottomRightPos = bottomRightCircle.getWorldPosition()
    const centerPos = topLeftPos.add(bottomRightPos).uniformScale(0.5)
    const camPos = this.camTrans.getWorldPosition()
    const directionToCenter = camPos.sub(centerPos).normalize()
    const right = this.camTrans.up.cross(directionToCenter).normalize()

    const width = this.getWidth()
    const topRightPos = topLeftPos.add(right.uniformScale(width))
    const bottomLeftPos = bottomRightPos.add(right.uniformScale(-width))

    const topRightCircle = this.circleTrans[1]
    const bottomLeftCircle = this.circleTrans[3]
    if (!topRightCircle || !bottomLeftCircle) return

    topRightCircle.setWorldPosition(topRightPos)
    bottomLeftCircle.setWorldPosition(bottomLeftPos)

    this.picAnchorTrans.setWorldPosition(bottomRightPos)
    const worldWidth = bottomRightPos.distance(bottomLeftPos)
    const worldHeight = topRightPos.distance(bottomRightPos)
    this.picAnchorTrans.setWorldScale(new vec3(worldWidth, worldHeight, 1))
    const rectRight = topRightPos.sub(topLeftPos).normalize()
    const rectUp = topLeftPos.sub(bottomLeftPos).normalize()
    const rectForward = rectRight.cross(rectUp).normalize()
    this.rotMat.column0 = rectRight
    this.rotMat.column1 = rectUp
    this.rotMat.column2 = rectForward
    const rectRotation = quat.fromRotationMat(this.rotMat)
    this.picAnchorTrans.setWorldRotation(rectRotation)

    this.loadingTrans.setWorldPosition(centerPos.add(rectForward.uniformScale(0.2)))
    this.loadingTrans.setWorldRotation(rectRotation)
  }

  update() {
    if (!this.rightDown) return

    if (
      this.holdOnlyThisPinch &&
      this.enableHoldPinchEnlarge &&
      !this.holdTriggeredThisPinch &&
      this.pinchDownTimeSeconds >= 0 &&
      this.hasVisibleDishTexture &&
      this.dishImageObj &&
      this.dishImageObj.enabled &&
      getTime() - this.pinchDownTimeSeconds >= HOLD_PINCH_TOGGLE_SECONDS
    ) {
      this.holdTriggeredThisPinch = true
      if (!this.isDishImageEnlarged) {
        print("[PictureBehavior] Hold pinch detected in update; enlarging dish image")
        this.toggleDishImageEnlarged()
      }
      this.clearCropPreviewInstant()
      return
    }

    if (this.holdOnlyThisPinch || this.cropStartWorld == null) return

    if (this.screenCropTexture.getColorspace() == 3) {
      this.captureRendMesh.mainPass.captureImage = ProceduralTextureProvider.createFromTexture(this.screenCropTexture)
    }

    this.applyRectFromTopLeftAndBottomRight(this.cropStartWorld, this.rightHand.thumbTip.position)
  }
}