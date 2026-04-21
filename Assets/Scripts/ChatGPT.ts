import {OpenAI} from "RemoteServiceGateway.lspkg/HostedExternal/OpenAI"
import {Promisfy} from "RemoteServiceGateway.lspkg/Utils/Promisfy"

@component
export class ChatGPT extends BaseScriptComponent {
  @input imageSearchBackendUrl: string = ""
  private static readonly DEFAULT_LOCAL_IMAGE_SEARCH_URL = "http://localhost:8787/api/image-search"

  private ImageQuality = CompressionQuality.MaximumQuality
  private ImageEncoding = EncodingType.Png
  private internetModule = require("LensStudio:InternetModule") as InternetModule

  onAwake() {}

  makeImageRequest(imageTex: Texture, callback) {
    print("Making image request...")
    Base64.encodeTextureAsync(
      imageTex,
      (base64String) => {
        print("Image encode Success!")
        const textQuery = `You are a vision assistant for Snap Spectacles.

Look at this image and identify the single menu item or dish name that is MOST centered in the image.

Rules:
- Only consider visible menu text
- Ignore surrounding text that is not a dish/menu item
- If multiple menu items are visible, choose only the one closest to the center of the image
- Return a very brief description of that one item: what it is, origin, and/or likely taste
- Keep the description short and natural
- If no readable menu item is detected, return exactly: No Menu Detected

Output rules:
- Return ONLY one of the following:
1. A JSON object in exactly this format:
{"Ingredient":"<dish name>","about":"<brief description>"}
2. Or exactly this plain text:
No menu detected

Additional constraints:
- "about" must be 9 words or fewer
- Do not list multiple dishes
- Do not explain your reasoning
- Do not add markdown
- Do not add any text before or after the JSON
- Capitalize the dish name normally

Examples:
{"Ingredient":"Calamari","about":"Fried squid, savory, lightly briny"}
No menu detected`
        this.sendGPTChat(textQuery, base64String, callback)
      },
      () => {
        print("Image encoding failed!")
        callback("")
      },
      this.ImageQuality,
      this.ImageEncoding
    )
  }

  async sendGPTChat(request: string, image64: string, callback: (response: string) => void) {
    OpenAI.chatCompletions({
      model: "gpt-4o",
      messages: [
        {
          role: "user",
          content: [
            {type: "text", text: request},
            {
              type: "image_url",
              image_url: {
                url: `data:image/jpeg;base64,` + image64
              }
            }
          ]
        }
      ],
      max_tokens: 100
    })
      .then((response) => {
        if (response.choices && response.choices.length > 0) {
          const content = response.choices[0].message.content ?? ""
          callback(content)
          print("Response from OpenAI: " + content)
        } else {
          print("OpenAI returned no choices; failing caption parse so UI can recover.")
          callback("")
        }
      })
      .catch((error) => {
        print("Error in OpenAI request: " + error)
        callback("")
      })
  }

  /**
   * Calls your backend image-search endpoint and returns a real web image URL.
   * Expected backend response shapes:
   * - {"imageUrl":"https://..."}
   * - {"url":"https://..."}
   * - {"results":[{"url":"https://..."}]}
   */
  makeDishImageUrlRequest(dishName: string, callback: (imageUrl: string | null) => void) {
    const inspectorUrl = (this.imageSearchBackendUrl ?? "").trim()
    const baseUrl = inspectorUrl.length > 0 ? inspectorUrl : ChatGPT.DEFAULT_LOCAL_IMAGE_SEARCH_URL
    if (!dishName) {
      print("Image search skipped: ingredient is empty.")
      callback(null)
      return
    }
    if (!inspectorUrl) {
      print("Image search URL empty in inspector, using default local backend: " + ChatGPT.DEFAULT_LOCAL_IMAGE_SEARCH_URL)
    }

    const hasQuery = baseUrl.indexOf("?") !== -1
    const requestUrl = baseUrl + (hasQuery ? "&" : "?") + "q=" + encodeURIComponent(dishName)

    const request = RemoteServiceHttpRequest.create()
    request.url = requestUrl
    print("Image search request: " + requestUrl)
    Promisfy.InternetModule.performHttpRequest(this.internetModule, request)
      .then((response) => {
        try {
          const body = (response.body ?? "").trim()
          if (body.indexOf("http://") === 0 || body.indexOf("https://") === 0) {
            callback(body)
            return
          }

          const parsed = JSON.parse(body)
          const imageUrl = parsed?.imageUrl ?? parsed?.image_url ?? parsed?.url ?? parsed?.results?.[0]?.url ?? null
          callback(typeof imageUrl === "string" ? imageUrl : null)
        } catch (e) {
          print("Invalid image-search backend response body: " + response.body)
          print("Invalid image-search backend response parse error: " + e)
          callback(null)
        }
      })
      .catch((error) => {
        print("Image-search backend request failed: " + error)
        callback(null)
      })
  }
}
