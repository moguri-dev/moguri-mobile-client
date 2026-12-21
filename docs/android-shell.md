# Android shell bridge

[`moguri-dev/moguri-android`](https://github.com/moguri-dev/moguri-android) loads this client in a WebView and adds two things the page reads: a token in the user agent and the object `window.MoguriAndroid`. This is the client's view of both; the shell's repository documents its side. The types live in [`src/gateway/push.ts`](../src/gateway/push.ts) and the readers in [`src/gateway/computer.ts`](../src/gateway/computer.ts).

A plain browser has neither, and nothing Android-specific shows there.

## User agent

The shell appends `MoguriAndroid/<versionName>` to the WebView's user agent. **About** falls back to it for the Android app's version when the shell has no `appInfo()`.

## `window.MoguriAndroid`

| Member | In | Used for |
| --- | --- | --- |
| `notificationsEnabled(): boolean` | every shell | The state of the notification switch |
| `enableNotifications(origin, token, profileId, protocolVersion): void` | every shell | Turning notifications on. Called again on every load while they are on, so the shell always has the current credential and protocol version. |
| `disableNotifications(): void` | every shell | Turning them off |
| `computerName?(): string` | shells with several computers | The name in the header |
| `openComputers?(): void` | shells with several computers | **Switch computer**, in the header and in the offline banner |
| `appInfo?(): string` | newer shells | **About**, and the sentence under the notification switch |
| `reportProtocolVersion?(protocolVersion: number): void` | newer shells | Called once per page load with the client's `PROTOCOL_VERSION`, so the shell's own About can show it even while notifications are off |
| `openAbout?(): void` | newer shells | **About the Android app** on the About screen |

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
  "backgroundCheckMinutes": 10
}
```

- `webView` is the WebView's package and version, or `null`.
- `backgroundCheckMinutes` is how often the shell looks for notifications while the app is off screen. A shell that sends it holds no permanent connection and shows no permanent notification, so the client says under the switch that notifications arrive at once while the app is open and within about that many minutes otherwise, later while the phone is idle. A shell that does not send it gets no such sentence.
- A field that is missing or has another type shows as `unknown` in **About**. Text that is not a JSON object is logged, and **About** falls back to the user agent.

## Testing

Unit tests and Playwright specs set a mocked `window.MoguriAndroid` and user agent (`tests/about.test.ts`, `tests/notifications.test.tsx`, `e2e/about.spec.ts`, `e2e/offline.spec.ts`, `e2e/phone.spec.ts`). Nothing here runs against a real APK.
