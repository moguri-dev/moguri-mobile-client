# Android shell bridge

[`moguri-dev/moguri-android`](https://github.com/moguri-dev/moguri-android) loads this client in a WebView and adds two things the page reads: a token in the user agent and the object `window.MoguriAndroid`. This is the client's view of both; the shell's repository documents its side. The types live in [`src/gateway/push.ts`](../src/gateway/push.ts) and the readers in [`src/gateway/computer.ts`](../src/gateway/computer.ts).

A plain browser has neither, and nothing Android-specific shows there.

## User agent

The shell appends `MoguriAndroid/<versionName>` to the WebView's user agent. **About** falls back to it for the Android app's version when the shell has no `appInfo()`.

## `window.MoguriAndroid`

| Member | In | Used for |
| --- | --- | --- |
| `notificationsEnabled(): boolean` | every shell | The state of the notification switch |
| `enableNotifications(origin, token, profileId, protocolVersion): void` | every shell | Turning notifications on, with the switch under **Settings**. Called again on every load while they are on, so the shell always has the current credential and protocol version. |
| `disableNotifications(): void` | every shell | Turning them off |
| `computerName?(): string` | shells with several computers | The name in the header |
| `openComputers?(): void` | shells with several computers | **Switch computer**, under **Settings** and in the offline banner |
| `appInfo?(): string` | newer shells | **About**, and the sentence under the notification switch in **Settings** |
| `reportProtocolVersion?(protocolVersion: number): void` | newer shells | Called once per page load with the client's `PROTOCOL_VERSION`, so the shell's own About can show it even while notifications are off |
| `openAbout?(): void` | newer shells | **About the Android app**, under **About** in **Settings** |

Released shells lack the optional members. The client checks each one with `typeof ... === "function"` before it calls it, and a call that throws is logged and treated as absent.

### `appInfo()`

A JSON object as text:

```json
{
  "versionName": "1.5.0",
  "versionCode": 1005000,
  "buildType": "release",
  "packageName": "dev.moguri.android",
  "androidRelease": "17",
  "sdkInt": 37,
  "webView": "com.example.webview 140.0.1.2",
  "backgroundCheckMinutes": 10,
  "fileChooser": true
}
```

- `webView` is the WebView's package and version, or `null`.
- `backgroundCheckMinutes` is how often the shell looks for notifications while the app is off screen. A shell that sends it holds no permanent connection and shows no permanent notification, so the client says under the switch that notifications arrive at once while the app is open and within about that many minutes otherwise, later while the phone is idle. A shell that does not send it gets no such sentence.
- A field that is missing or has another type shows as `unknown` in **About**. Text that is not a JSON object is logged, and **About** falls back to the user agent.

### `fileChooser`

`appInfo()` may add `"fileChooser": true`. It says that the shell opens the phone's file picker when the page activates an `<input type="file">`, which the composer's photo and file buttons are. A WebView does nothing for such an input unless the shell's `WebChromeClient` implements `onShowFileChooser`, and the page gets no event when nothing happens, so it cannot find this out by itself.

Released shells set only a `WebViewClient` on the main WebView and have no `onShowFileChooser`. In them the photo and file buttons open nothing. The client therefore shows a sentence under those buttons in every shell that does not send `fileChooser: true`, saying to update the app or to open the address in a browser, and **About** has a **File picker** line. Long pasted text still becomes an attachment in every shell, because it needs no picker.

What the shell has to add:

1. Set a `WebChromeClient` on the main WebView that overrides `onShowFileChooser(webView, filePathCallback, fileChooserParams)`.
2. Launch the system picker from it with an `ActivityResultLauncher` registered through `registerForActivityResult` (for example `ActivityResultContracts.StartActivityForResult` with `fileChooserParams.createIntent()`, which carries the input's `accept` types and `multiple`), and return `true`.
3. Call `filePathCallback.onReceiveValue(...)` exactly once per request: with the picked URIs (`WebChromeClient.FileChooserParams.parseResult(resultCode, data)`, or the clip data for several files), or with `null` when the user cancels. A request that is never answered blocks every later one, so answer a pending callback with `null` before starting a new one.
4. Report `"fileChooser": true` from `appInfo()`.

The system picker needs no storage or camera permission. Offering the camera directly is optional: it needs a capture intent of the shell's own with a `FileProvider` URI, and the `CAMERA` permission only if the manifest declares it.

## Testing

Unit tests and Playwright specs set a mocked `window.MoguriAndroid` and user agent (`tests/about.test.ts`, `tests/notifications.test.tsx`, `tests/settings.test.tsx`, `e2e/about.spec.ts`, `e2e/attachments.spec.ts`, `e2e/offline.spec.ts`, `e2e/phone.spec.ts`). Nothing here runs against a real APK.
