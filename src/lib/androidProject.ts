import JSZip from 'jszip';

export interface AndroidSourceFile {
  path: string;
  label: string;
  language: string;
  description: string;
  content: string;
}

export function buildAndroidProjectFiles(serverUrl: string): AndroidSourceFile[] {
  const cleanUrl = serverUrl.replace(/\/+$/, '');

  return [
    {
      path: 'settings.gradle.kts',
      label: 'settings.gradle.kts',
      language: 'kotlin',
      description: 'Root Gradle settings for Android Studio',
      content: `pluginManagement {
    repositories {
        google()
        mavenCentral()
        gradlePluginPortal()
    }
}
dependencyResolutionManagement {
    repositoriesMode.set(RepositoriesMode.FAIL_ON_PROJECT_REPOS)
    repositories {
        google()
        mavenCentral()
    }
}
rootProject.name = "DialBridgeAgent"
include(":app")
`,
    },
    {
      path: 'build.gradle.kts',
      label: 'build.gradle.kts',
      language: 'kotlin',
      description: 'Top-level Kotlin and Android Gradle plugin versions',
      content: `plugins {
    id("com.android.application") version "8.7.2" apply false
    id("org.jetbrains.kotlin.android") version "2.0.21" apply false
}
`,
    },
    {
      path: 'gradle.properties',
      label: 'gradle.properties',
      language: 'properties',
      description: 'Enables AndroidX, non-transitive R classes, and Gradle JVM memory settings',
      content: `org.gradle.jvmargs=-Xmx2048m -Dfile.encoding=UTF-8
android.useAndroidX=true
android.nonTransitiveRClass=true
kotlin.code.style=official
`,
    },
    {
      path: 'app/build.gradle.kts',
      label: 'app/build.gradle.kts',
      language: 'kotlin',
      description: 'App module config with OkHttp WebSocket client and EncryptedSharedPreferences',
      content: `plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "com.dialbridge.agent"
    compileSdk = 35

    defaultConfig {
        applicationId = "com.dialbridge.agent"
        minSdk = 28 // Android 9+ required for TelecomManager.acceptRingingCall()
        targetSdk = 35
        versionCode = 1
        versionName = "1.0.0"
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
}

dependencies {
    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.appcompat:appcompat:1.7.0")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.security:security-crypto:1.1.0-alpha06")
    implementation("com.squareup.okhttp3:okhttp:4.12.0")
    implementation("org.json:json:20240303")
}
`,
    },
    {
      path: 'app/src/main/AndroidManifest.xml',
      label: 'AndroidManifest.xml',
      language: 'xml',
      description: 'SIM calling, call answering, foreground service, and Default Dialer role declarations',
      content: `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android">

    <uses-permission android:name="android.permission.INTERNET" />
    <uses-permission android:name="android.permission.CALL_PHONE" />
    <uses-permission android:name="android.permission.READ_PHONE_STATE" />
    <uses-permission android:name="android.permission.ANSWER_PHONE_CALLS" />
    <uses-permission android:name="android.permission.READ_CALL_LOG" />
    <uses-permission android:name="android.permission.SEND_SMS" />
    <uses-permission android:name="android.permission.RECEIVE_SMS" />
    <uses-permission android:name="android.permission.READ_SMS" />
    <uses-permission android:name="android.permission.MODIFY_AUDIO_SETTINGS" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE" />
    <uses-permission android:name="android.permission.FOREGROUND_SERVICE_PHONE_CALL" />
    <uses-permission android:name="android.permission.MANAGE_OWN_CALLS" />
    <uses-permission android:name="android.permission.POST_NOTIFICATIONS" />

    <application
        android:allowBackup="false"
        android:label="DialBridge Agent"
        android:supportsRtl="true"
        android:theme="@style/Theme.Material3.DayNight.NoActionBar"
        android:usesCleartextTraffic="false">

        <activity
            android:name=".MainActivity"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.MAIN" />
                <category android:name="android.intent.category.LAUNCHER" />
            </intent-filter>
            <!-- Required so Android lets the user pick DialBridge as Default Phone App -->
            <intent-filter>
                <action android:name="android.intent.action.DIAL" />
                <category android:name="android.intent.category.DEFAULT" />
            </intent-filter>
            <intent-filter>
                <action android:name="android.intent.action.DIAL" />
                <category android:name="android.intent.category.DEFAULT" />
                <data android:scheme="tel" />
            </intent-filter>
        </activity>

        <!-- Keeps WebSocket alive while phone screen is locked -->
        <service
            android:name=".CallBridgeService"
            android:exported="false"
            android:foregroundServiceType="phoneCall" />

        <!-- Gives full Answer, Reject, Hold, Mute, Speaker, and DTMF control on Android 10+ -->
        <service
            android:name=".CallInCallService"
            android:exported="true"
            android:permission="android.permission.BIND_INCALL_SERVICE">
            <meta-data
                android:name="android.telecom.IN_CALL_SERVICE_UI"
                android:value="true" />
            <intent-filter>
                <action android:name="android.telecom.InCallService" />
            </intent-filter>
        </service>

        <!-- Receives incoming SIM SMS and forwards them to the web inbox & webhook -->
        <receiver
            android:name=".SmsReceiver"
            android:exported="true"
            android:permission="android.permission.BROADCAST_SMS">
            <intent-filter android:priority="999">
                <action android:name="android.provider.Telephony.SMS_RECEIVED" />
            </intent-filter>
        </receiver>

    </application>
</manifest>
`,
    },
    {
      path: 'app/src/main/java/com/dialbridge/agent/CallInCallService.kt',
      label: 'CallInCallService.kt',
      language: 'kotlin',
      description: 'Native Android Telecom hook for answering, rejecting, holding, DTMF, and audio routing',
      content: `package com.dialbridge.agent

import android.os.Build
import android.telecom.Call
import android.telecom.CallAudioState
import android.telecom.InCallService
import android.telecom.VideoProfile
import org.json.JSONObject

class CallInCallService : InCallService() {

    companion object {
        @Volatile
        var instance: CallInCallService? = null

        @Volatile
        var activeCall: Call? = null

        fun answerCall() {
            activeCall?.answer(VideoProfile.STATE_AUDIO_ONLY)
        }

        fun rejectOrEndCall() {
            val call = activeCall ?: return
            if (call.state == Call.STATE_RINGING) {
                call.reject(false, null)
            } else {
                call.disconnect()
            }
        }

        fun setHold(enabled: Boolean) {
            val call = activeCall ?: return
            if (enabled) call.hold() else call.unhold()
        }

        fun mergeActiveCalls(): Boolean {
            val list = instance?.calls?.filter {
                it.state == Call.STATE_ACTIVE || it.state == Call.STATE_HOLDING
            } ?: return false
            if (list.size < 2) return false
            val primary = list.firstOrNull { it.state == Call.STATE_ACTIVE } ?: list[0]
            val other = list.firstOrNull { it != primary } ?: return false
            primary.conference(other)
            return true
        }

        fun sendDtmf(digit: Char) {
            val call = activeCall ?: return
            call.playDtmfTone(digit)
            call.stopDtmfTone()
        }

        fun setMutedState(muted: Boolean) {
            instance?.setMuted(muted)
        }

        fun setSpeakerState(enabled: Boolean) {
            val route = if (enabled) {
                CallAudioState.ROUTE_SPEAKER
            } else {
                CallAudioState.ROUTE_WIRED_OR_EARPIECE
            }
            instance?.setAudioRoute(route)
        }

        fun setAudioRouteNamed(routeName: String) {
            val route = when (routeName) {
                "bluetooth" -> CallAudioState.ROUTE_BLUETOOTH
                "wired" -> CallAudioState.ROUTE_WIRED_HEADSET
                "speaker" -> CallAudioState.ROUTE_SPEAKER
                else -> CallAudioState.ROUTE_EARPIECE
            }
            instance?.setAudioRoute(route)
        }
    }

    private val callback = object : Call.Callback() {
        override fun onStateChanged(call: Call, state: Int) {
            emitCallState(call, state)
        }
    }

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onDestroy() {
        if (instance == this) instance = null
        super.onDestroy()
    }

    override fun onCallAdded(call: Call) {
        activeCall = call
        call.registerCallback(callback)
        emitCallState(call, call.state)
    }

    override fun onCallRemoved(call: Call) {
        call.unregisterCallback(callback)
        val remaining = calls.firstOrNull { it != call && it.state != Call.STATE_DISCONNECTED }
        if (remaining != null) {
            activeCall = remaining
            emitCallState(remaining, remaining.state)
        } else if (activeCall == call) {
            activeCall = null
            CallBridgeService.sendCallIdle()
        }
    }

    private fun emitCallState(call: Call, state: Int) {
        val number = call.details.handle?.schemeSpecificPart ?: "Unknown"
        val mapped = when (state) {
            Call.STATE_RINGING -> "RINGING_INCOMING"
            Call.STATE_DIALING, Call.STATE_CONNECTING -> "DIALING"
            Call.STATE_ACTIVE -> "ACTIVE"
            Call.STATE_HOLDING -> "HOLD"
            Call.STATE_DISCONNECTED -> "IDLE"
            else -> return
        }
        val direction = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            if (call.details.callDirection == Call.Details.DIRECTION_INCOMING) "incoming" else "outgoing"
        } else {
            if (state == Call.STATE_RINGING) "incoming" else "outgoing"
        }
        val payload = JSONObject()
            .put("type", "CALL_STATE")
            .put("call", JSONObject()
                .put("number", number)
                .put("state", mapped)
                .put("direction", direction)
            )
        CallBridgeService.reportCallState(mapped, number, direction)
        CallBridgeService.sendEvent(payload)
    }
}
`,
    },
    {
      path: 'app/src/main/java/com/dialbridge/agent/SmsReceiver.kt',
      label: 'SmsReceiver.kt',
      language: 'kotlin',
      description: 'Captures incoming SMS messages from your SIM card and forwards them to DialBridge & webhooks',
      content: `package com.dialbridge.agent

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.provider.Telephony

class SmsReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        if (intent.action != Telephony.Sms.Intents.SMS_RECEIVED_ACTION) return
        val messages = Telephony.Sms.Intents.getMessagesFromIntent(intent)
        if (messages.isNullOrEmpty()) return

        val sender = messages[0].displayOriginatingAddress ?: return
        val fullBody = buildString {
            for (part in messages) {
                append(part.displayMessageBody ?: "")
            }
        }.trim()
        if (fullBody.isEmpty()) return

        val simSlot = intent.getIntExtra("slot", intent.getIntExtra("simSlot", 0)) + 1
        CallBridgeService.reportIncomingSms(
            number = sender,
            body = fullBody,
            simSlot = simSlot.coerceIn(1, 2),
            timestamp = messages[0].timestampMillis
        )
    }
}
`,
    },
    {
      path: 'app/src/main/java/com/dialbridge/agent/CallBridgeService.kt',
      label: 'CallBridgeService.kt',
      language: 'kotlin',
      description: 'Foreground WebSocket service with live status bus, dual-SIM routing, and clean disconnect',
      content: `package com.dialbridge.agent

import android.annotation.SuppressLint
import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.app.role.RoleManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.provider.Telephony
import android.telecom.TelecomManager
import android.telephony.SmsManager
import android.telephony.SubscriptionManager
import androidx.core.app.NotificationCompat
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale
import java.util.concurrent.TimeUnit

class CallBridgeService : Service() {

    companion object {
        const val CHANNEL_ID = "dialbridge_channel"
        const val ACTION_DISCONNECT = "com.dialbridge.agent.ACTION_DISCONNECT"
        const val EXTRA_WS_URL = "ws_url"
        const val EXTRA_ROOM_ID = "room_id"
        const val EXTRA_DEVICE_TOKEN = "device_token"

        private const val MAX_LOG_LINES = 40
        private val mainHandler = Handler(Looper.getMainLooper())
        private val timeFormat = SimpleDateFormat("HH:mm:ss", Locale.getDefault())

        @Volatile
        private var socket: WebSocket? = null

        @Volatile
        var connectionState: String = "DISCONNECTED"

        @Volatile
        var connectedRoomId: String = ""

        @Volatile
        var detectedSims: String = "—"

        @Volatile
        var activeCallSummary: String = "Idle — waiting for calls"

        private val logLines = ArrayList<String>()

        @Volatile
        var onUiUpdate: (() -> Unit)? = null

        fun getActivityLogText(): String {
            synchronized(logLines) {
                return if (logLines.isEmpty()) {
                    "No bridge activity yet."
                } else {
                    logLines.joinToString("\\n")
                }
            }
        }

        fun clearActivityLog() {
            synchronized(logLines) {
                logLines.clear()
            }
            notifyUi()
        }

        fun addLog(message: String) {
            val stamp = timeFormat.format(Date())
            val line = "$stamp  $message"
            synchronized(logLines) {
                logLines.add(0, line)
                if (logLines.size > MAX_LOG_LINES) {
                    logLines.removeAt(logLines.lastIndex)
                }
            }
            notifyUi()
        }

        fun reportCallState(state: String, number: String, direction: String) {
            activeCallSummary = when (state) {
                "RINGING_INCOMING" -> "Incoming call: $number"
                "DIALING" -> "Dialing out: $number"
                "ACTIVE" -> "Connected ($direction): $number"
                "HOLD" -> "On hold: $number"
                else -> "Idle — waiting for calls"
            }
            addLog("Call state: $state · $number")
        }

        private fun notifyUi() {
            mainHandler.post { onUiUpdate?.invoke() }
        }

        fun sendEvent(event: JSONObject) {
            val envelope = JSONObject()
                .put("type", "DEVICE_EVENT")
                .put("event", event)
            socket?.send(envelope.toString())
        }

        fun sendCallIdle() {
            activeCallSummary = "Idle — waiting for calls"
            addLog("Call ended (IDLE)")
            val event = JSONObject()
                .put("type", "CALL_STATE")
                .put("call", JSONObject().put("state", "IDLE"))
            sendEvent(event)
        }

        fun reportIncomingSms(number: String, body: String, simSlot: Int, timestamp: Long) {
            addLog("SMS in ($number): \${body.take(40)}")
            val event = JSONObject()
                .put("type", "SMS_RECEIVED")
                .put("sms", JSONObject()
                    .put("id", "sms-\${timestamp}-\${number.hashCode()}")
                    .put("number", number)
                    .put("body", body)
                    .put("simSlot", simSlot)
                    .put("timestamp", timestamp)
                )
            sendEvent(event)
        }
    }

    private val client = OkHttpClient.Builder()
        .pingInterval(20, TimeUnit.SECONDS)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .build()

    private val handler = Handler(Looper.getMainLooper())
    private var currentWsUrl: String = ""
    private var shouldReconnect = true

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == ACTION_DISCONNECT) {
            disconnectAndStop("Disconnected by user")
            return START_NOT_STICKY
        }

        startForeground(101, buildNotification("Connecting to DialBridge..."))
        val baseWsUrl = intent?.getStringExtra(EXTRA_WS_URL) ?: return START_STICKY
        val roomId = intent.getStringExtra(EXTRA_ROOM_ID) ?: return START_STICKY
        val token = intent.getStringExtra(EXTRA_DEVICE_TOKEN) ?: return START_STICKY

        shouldReconnect = true
        connectedRoomId = roomId
        connectionState = "CONNECTING"
        currentWsUrl = "$baseWsUrl/ws?role=device&roomId=$roomId&token=$token"
        addLog("Connecting to room $roomId...")
        connect()
        return START_STICKY
    }

    private fun connect() {
        val request = Request.Builder().url(currentWsUrl).build()
        socket?.cancel()
        socket = client.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                connectionState = "CONNECTED"
                updateNotification("Bridge successful — ready for calls")
                addLog("Bridge connected successfully")
                sendDeviceHeartbeat()
                notifyUi()
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                try {
                    val msg = JSONObject(text)
                    if (msg.optString("type") == "COMMAND") {
                        handleCommand(msg.getJSONObject("command"))
                    }
                } catch (e: Exception) {
                    addLog("Message error: \${e.message}")
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                if (!shouldReconnect) {
                    connectionState = "DISCONNECTED"
                    notifyUi()
                    return
                }
                connectionState = "CONNECTING"
                updateNotification("Disconnected — retrying")
                addLog("Connection closed ($code) — retrying in 4s")
                scheduleReconnect()
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                if (!shouldReconnect) {
                    connectionState = "DISCONNECTED"
                    notifyUi()
                    return
                }
                connectionState = "CONNECTING"
                updateNotification("Connection lost — retrying")
                addLog("Connection error: \${t.message ?: "retrying"}")
                scheduleReconnect()
            }
        })
    }

    private fun disconnectAndStop(reason: String) {
        shouldReconnect = false
        handler.removeCallbacksAndMessages(null)
        socket?.close(1000, reason)
        socket = null
        connectionState = "DISCONNECTED"
        activeCallSummary = "Idle — waiting for calls"
        connectedRoomId = ""
        addLog(reason)
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun scheduleReconnect() {
        if (!shouldReconnect || currentWsUrl.isBlank()) return
        handler.postDelayed({ connect() }, 4000)
    }

    @SuppressLint("MissingPermission")
    private fun handleCommand(cmd: JSONObject) {
        when (cmd.optString("type")) {
            "PLACE_CALL" -> {
                val number = cmd.optString("number").trim()
                val simSlot = cmd.optInt("simSlot", 1).coerceIn(1, 2)
                if (number.isNotEmpty()) {
                    addLog("Cmd: Dial $number (SIM $simSlot)")
                    val uri = Uri.fromParts("tel", number, null)
                    val telecom = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                    val extras = Bundle()
                    try {
                        val accounts = telecom.callCapablePhoneAccounts
                        if (accounts.isNotEmpty()) {
                            val index = (simSlot - 1).coerceIn(0, accounts.lastIndex)
                            extras.putParcelable(TelecomManager.EXTRA_PHONE_ACCOUNT_HANDLE, accounts[index])
                            val label = telecom.getPhoneAccount(accounts[index])?.label?.toString()
                            if (!label.isNullOrBlank()) {
                                addLog("Using SIM $simSlot: $label")
                            }
                        }
                    } catch (_: SecurityException) {
                        addLog("SIM lookup restricted — using default SIM")
                    }
                    telecom.placeCall(uri, extras)
                }
            }
            "ANSWER_CALL" -> {
                addLog("Cmd: Answer call")
                if (CallInCallService.activeCall != null) {
                    CallInCallService.answerCall()
                } else {
                    val telecom = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                    telecom.acceptRingingCall()
                }
            }
            "REJECT_CALL", "END_CALL" -> {
                addLog("Cmd: \${cmd.optString("type")}")
                if (CallInCallService.activeCall != null) {
                    CallInCallService.rejectOrEndCall()
                } else {
                    val telecom = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                    telecom.endCall()
                }
            }
            "SET_MUTE" -> {
                val muted = cmd.optBoolean("enabled")
                addLog("Cmd: Mute = $muted")
                CallInCallService.setMutedState(muted)
            }
            "SET_SPEAKER" -> {
                val spk = cmd.optBoolean("enabled")
                addLog("Cmd: Speaker = $spk")
                CallInCallService.setSpeakerState(spk)
            }
            "SET_AUDIO_ROUTE" -> {
                val route = cmd.optString("audioRoute")
                addLog("Cmd: Audio route -> $route")
                CallInCallService.setAudioRouteNamed(route)
            }
            "SET_HOLD" -> {
                val hold = cmd.optBoolean("enabled")
                addLog("Cmd: Hold = $hold")
                CallInCallService.setHold(hold)
            }
            "MERGE_CALLS" -> {
                val merged = CallInCallService.mergeActiveCalls()
                addLog(if (merged) "Cmd: Merged active calls into 3-way conference" else "Cmd: Merge skipped (need 2 active/held calls)")
            }
            "SEND_DTMF" -> {
                val digit = cmd.optString("digit")
                if (digit.isNotEmpty()) {
                    addLog("Cmd: DTMF tone $digit")
                    CallInCallService.sendDtmf(digit[0])
                }
            }
            "SEND_SMS" -> {
                val smsId = cmd.optString("smsId")
                val number = cmd.optString("number").trim()
                val text = cmd.optString("body")
                val simSlot = cmd.optInt("simSlot", 1).coerceIn(1, 2)
                if (number.isNotEmpty() && text.isNotEmpty()) {
                    sendSmsNow(smsId, number, text, simSlot)
                }
            }
            "SYNC_SMS" -> {
                syncRecentSms()
            }
        }
    }

    @SuppressLint("MissingPermission")
    private fun getSmsManagerForSlot(simSlot: Int): SmsManager {
        try {
            val subMgr = getSystemService(Context.TELEPHONY_SUBSCRIPTION_SERVICE) as SubscriptionManager
            val subs = subMgr.activeSubscriptionInfoList
            if (!subs.isNullOrEmpty()) {
                val targetSub = subs.find { it.simSlotIndex == simSlot - 1 } ?: subs[0]
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                    return getSystemService(SmsManager::class.java).createForSubscriptionId(targetSub.subscriptionId)
                }
                @Suppress("DEPRECATION")
                return SmsManager.getSmsManagerForSubscriptionId(targetSub.subscriptionId)
            }
        } catch (_: Exception) {
            // Fall back to default SMS manager
        }
        return if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            getSystemService(SmsManager::class.java)
        } else {
            @Suppress("DEPRECATION")
            SmsManager.getDefault()
        }
    }

    private fun sendSmsNow(smsId: String, number: String, text: String, simSlot: Int) {
        try {
            val smsManager = getSmsManagerForSlot(simSlot)
            val parts = smsManager.divideMessage(text)
            if (parts.size > 1) {
                smsManager.sendMultipartTextMessage(number, null, parts, null, null)
            } else {
                smsManager.sendTextMessage(number, null, text, null, null)
            }
            addLog("SMS sent -> $number (SIM $simSlot)")
            sendEvent(
                JSONObject()
                    .put("type", "SMS_STATUS")
                    .put("sms", JSONObject().put("id", smsId).put("status", "sent"))
            )
        } catch (e: Exception) {
            addLog("SMS failed -> $number: \${e.message}")
            sendEvent(
                JSONObject()
                    .put("type", "SMS_STATUS")
                    .put("sms", JSONObject()
                        .put("id", smsId)
                        .put("status", "failed")
                        .put("error", e.message ?: "SMS send failed")
                    )
            )
        }
    }

    @SuppressLint("MissingPermission")
    private fun syncRecentSms() {
        try {
            val list = JSONArray()
            contentResolver.query(
                Telephony.Sms.CONTENT_URI,
                arrayOf(Telephony.Sms._ID, Telephony.Sms.ADDRESS, Telephony.Sms.BODY, Telephony.Sms.TYPE, Telephony.Sms.DATE),
                null,
                null,
                "\${Telephony.Sms.DATE} DESC"
            )?.use { cursor ->
                var count = 0
                while (cursor.moveToNext() && count < 40) {
                    val id = cursor.getString(0) ?: continue
                    val address = cursor.getString(1) ?: continue
                    val body = cursor.getString(2) ?: continue
                    val type = cursor.getInt(3)
                    val date = cursor.getLong(4)
                    val isIncoming = type == Telephony.Sms.MESSAGE_TYPE_INBOX
                    list.put(
                        JSONObject()
                            .put("id", "device-sms-$id")
                            .put("number", address)
                            .put("body", body)
                            .put("direction", if (isIncoming) "incoming" else "outgoing")
                            .put("status", if (isIncoming) "received" else "sent")
                            .put("timestamp", date)
                    )
                    count += 1
                }
            }
            sendEvent(JSONObject().put("type", "SMS_SYNC").put("smsList", list))
            addLog("Synced \${list.length()} SMS messages")
        } catch (e: Exception) {
            addLog("SMS sync error: \${e.message}")
        }
    }

    @SuppressLint("MissingPermission")
    private fun sendDeviceHeartbeat() {
        val bm = getSystemService(Context.BATTERY_SERVICE) as BatteryManager
        val level = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
        var carrierLabel = "SIM 1"
        try {
            val telecom = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
            val accounts = telecom.callCapablePhoneAccounts
            if (accounts.isNotEmpty()) {
                val labels = accounts.mapIndexed { idx, handle ->
                    telecom.getPhoneAccount(handle)?.label?.toString()?.take(18) ?: "SIM \${idx + 1}"
                }
                carrierLabel = labels.joinToString(" / ")
            }
        } catch (_: SecurityException) {
            // Keep default label
        }
        detectedSims = carrierLabel
        val isDefaultDialer = try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val roleManager = getSystemService(RoleManager::class.java)
                roleManager?.isRoleHeld(RoleManager.ROLE_DIALER) == true
            } else {
                val telecom = getSystemService(Context.TELECOM_SERVICE) as TelecomManager
                telecom.defaultDialerPackage == packageName
            }
        } catch (_: Exception) {
            false
        }
        addLog("Detected SIMs: $carrierLabel · Battery $level% · Default dialer: $isDefaultDialer")
        val payload = JSONObject()
            .put("type", "DEVICE_STATUS")
            .put("device", JSONObject()
                .put("name", "\${Build.MANUFACTURER} \${Build.MODEL}")
                .put("androidVersion", "Android \${Build.VERSION.RELEASE}")
                .put("carrierName", carrierLabel)
                .put("batteryLevel", level)
                .put("isDefaultDialer", isDefaultDialer)
            )
        sendEvent(payload)
    }

    private fun buildNotification(text: String): Notification {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        if (nm.getNotificationChannel(CHANNEL_ID) == null) {
            nm.createNotificationChannel(
                NotificationChannel(CHANNEL_ID, "DialBridge Service", NotificationManager.IMPORTANCE_LOW)
            )
        }
        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("DialBridge Active")
            .setContentText(text)
            .setSmallIcon(android.R.drawable.stat_sys_phone_call)
            .setOngoing(true)
            .build()
    }

    private fun updateNotification(text: String) {
        val nm = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        nm.notify(101, buildNotification(text))
    }

    override fun onDestroy() {
        shouldReconnect = false
        handler.removeCallbacksAndMessages(null)
        socket?.close(1000, "Service stopped")
        socket = null
        connectionState = "DISCONNECTED"
        notifyUi()
        super.onDestroy()
    }
}
`,
    },
    {
      path: 'app/src/main/java/com/dialbridge/agent/MainActivity.kt',
      label: 'MainActivity.kt',
      language: 'kotlin',
      description: 'Pairing screen with Bridge Successful banner, Disconnect button, and live call activity log',
      content: `package com.dialbridge.agent

import android.Manifest
import android.app.role.RoleManager
import android.content.Intent
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import kotlin.concurrent.thread

class MainActivity : AppCompatActivity() {

    private val http = OkHttpClient()

    private lateinit var statusCard: LinearLayout
    private lateinit var statusTitle: TextView
    private lateinit var statusDetail: TextView
    private lateinit var activeCallText: TextView
    private lateinit var activityLogText: TextView
    private lateinit var pairButton: Button
    private lateinit var disconnectButton: Button

    private val permissionsLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { /* User grants phone & call permissions */ }

    private val roleLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) { /* Optional Default Dialer role result */ }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        val serverInput = findViewById<EditText>(R.id.serverUrlInput)
        val roomInput = findViewById<EditText>(R.id.roomIdInput)
        val codeInput = findViewById<EditText>(R.id.pairingCodeInput)
        val dialerRoleButton = findViewById<Button>(R.id.dialerRoleButton)
        val clearLogButton = findViewById<Button>(R.id.clearLogButton)

        statusCard = findViewById(R.id.statusCard)
        statusTitle = findViewById(R.id.statusTitle)
        statusDetail = findViewById(R.id.statusDetail)
        activeCallText = findViewById(R.id.activeCallText)
        activityLogText = findViewById(R.id.activityLogText)
        pairButton = findViewById(R.id.pairButton)
        disconnectButton = findViewById(R.id.disconnectButton)

        serverInput.setText("${cleanUrl}")

        requestRequiredPermissions()

        dialerRoleButton.setOnClickListener {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                val roleManager = getSystemService(RoleManager::class.java)
                if (roleManager.isRoleAvailable(RoleManager.ROLE_DIALER)) {
                    roleLauncher.launch(roleManager.createRequestRoleIntent(RoleManager.ROLE_DIALER))
                }
            }
        }

        clearLogButton.setOnClickListener {
            CallBridgeService.clearActivityLog()
        }

        disconnectButton.setOnClickListener {
            clearSavedToken()
            val stopIntent = Intent(this, CallBridgeService::class.java)
                .setAction(CallBridgeService.ACTION_DISCONNECT)
            startService(stopIntent)
            renderBridgeState()
        }

        pairButton.setOnClickListener {
            val baseUrl = serverInput.text.toString().trim().trimEnd('/')
            val roomId = roomInput.text.toString().trim().lowercase()
            val code = codeInput.text.toString().trim()

            CallBridgeService.addLog("Pairing with room $roomId...")
            statusCard.setBackgroundColor(Color.parseColor("#FFFBEB"))
            statusTitle.setTextColor(Color.parseColor("#92400E"))
            statusTitle.text = "Connecting..."
            statusDetail.text = "Verifying pairing code with server"

            thread {
                try {
                    val bodyJson = JSONObject()
                        .put("roomId", roomId)
                        .put("pairingCode", code)
                        .put("deviceName", "\${Build.MANUFACTURER} \${Build.MODEL}")
                        .put("androidVersion", "Android \${Build.VERSION.RELEASE}")

                    val request = Request.Builder()
                        .url("$baseUrl/api/device/pair")
                        .post(bodyJson.toString().toRequestBody("application/json".toMediaType()))
                        .build()

                    http.newCall(request).execute().use { res ->
                        val raw = res.body?.string().orEmpty()
                        if (!res.isSuccessful) {
                            CallBridgeService.addLog("Pairing failed: $raw")
                            runOnUiThread {
                                statusCard.setBackgroundColor(Color.parseColor("#FEF2F2"))
                                statusTitle.setTextColor(Color.parseColor("#B91C1C"))
                                statusTitle.text = "Pairing Failed"
                                statusDetail.text = raw
                            }
                            return@thread
                        }
                        val data = JSONObject(raw)
                        val token = data.getString("deviceToken")
                        saveTokenSecurely(token)

                        val wsUrl = baseUrl
                            .replace("https://", "wss://")
                            .replace("http://", "ws://")

                        val serviceIntent = Intent(this, CallBridgeService::class.java)
                            .putExtra(CallBridgeService.EXTRA_WS_URL, wsUrl)
                            .putExtra(CallBridgeService.EXTRA_ROOM_ID, roomId)
                            .putExtra(CallBridgeService.EXTRA_DEVICE_TOKEN, token)

                        ContextCompat.startForegroundService(this, serviceIntent)
                    }
                } catch (e: Exception) {
                    CallBridgeService.addLog("Error: \${e.message}")
                    runOnUiThread {
                        statusCard.setBackgroundColor(Color.parseColor("#FEF2F2"))
                        statusTitle.setTextColor(Color.parseColor("#B91C1C"))
                        statusTitle.text = "Connection Error"
                        statusDetail.text = e.message ?: "Could not reach server"
                    }
                }
            }
        }
    }

    override fun onResume() {
        super.onResume()
        CallBridgeService.onUiUpdate = { renderBridgeState() }
        renderBridgeState()
    }

    override fun onPause() {
        CallBridgeService.onUiUpdate = null
        super.onPause()
    }

    private fun renderBridgeState() {
        when (CallBridgeService.connectionState) {
            "CONNECTED" -> {
                statusCard.setBackgroundColor(Color.parseColor("#ECFDF5"))
                statusTitle.setTextColor(Color.parseColor("#065F46"))
                statusTitle.text = "Bridge Successful — Connected"
                statusDetail.text = "Room: \${CallBridgeService.connectedRoomId}  ·  SIMs: \${CallBridgeService.detectedSims}"
                pairButton.visibility = View.GONE
                disconnectButton.visibility = View.VISIBLE
            }
            "CONNECTING" -> {
                statusCard.setBackgroundColor(Color.parseColor("#FFFBEB"))
                statusTitle.setTextColor(Color.parseColor("#92400E"))
                statusTitle.text = "Connecting to Bridge..."
                statusDetail.text = "Room: \${CallBridgeService.connectedRoomId}"
                pairButton.visibility = View.GONE
                disconnectButton.visibility = View.VISIBLE
            }
            else -> {
                statusCard.setBackgroundColor(Color.parseColor("#F1F5F9"))
                statusTitle.setTextColor(Color.parseColor("#0F172A"))
                statusTitle.text = "Not Connected"
                statusDetail.text = "Enter your Room ID and 6-digit pairing code below."
                pairButton.visibility = View.VISIBLE
                disconnectButton.visibility = View.GONE
            }
        }
        activeCallText.text = CallBridgeService.activeCallSummary
        activityLogText.text = CallBridgeService.getActivityLogText()
    }

    private fun getSecurePrefs() = EncryptedSharedPreferences.create(
        this,
        "dialbridge_secure_prefs",
        MasterKey.Builder(this)
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    private fun saveTokenSecurely(token: String) {
        getSecurePrefs().edit().putString("device_token", token).apply()
    }

    private fun clearSavedToken() {
        try {
            getSecurePrefs().edit().remove("device_token").apply()
        } catch (_: Exception) {
            // Safe ignore if keystore entry not yet created
        }
    }

    private fun requestRequiredPermissions() {
        val list = mutableListOf(
            Manifest.permission.CALL_PHONE,
            Manifest.permission.READ_PHONE_STATE,
            Manifest.permission.ANSWER_PHONE_CALLS,
            Manifest.permission.READ_CALL_LOG,
            Manifest.permission.SEND_SMS,
            Manifest.permission.RECEIVE_SMS,
            Manifest.permission.READ_SMS
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            list.add(Manifest.permission.POST_NOTIFICATIONS)
        }
        permissionsLauncher.launch(list.toTypedArray())
    }
}
`,
    },
    {
      path: 'app/src/main/res/layout/activity_main.xml',
      label: 'activity_main.xml',
      language: 'xml',
      description: 'Scrollable native UI with Bridge Successful banner, Disconnect button, and live call activity log',
      content: `<?xml version="1.0" encoding="utf-8"?>
<ScrollView xmlns:android="http://schemas.android.com/apk/res/android"
    android:layout_width="match_parent"
    android:layout_height="match_parent"
    android:background="#F8FAFC"
    android:fillViewport="true">

    <LinearLayout
        android:layout_width="match_parent"
        android:layout_height="wrap_content"
        android:orientation="vertical"
        android:padding="20dp">

        <TextView
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:text="DialBridge Agent"
            android:textColor="#0F172A"
            android:textSize="24sp"
            android:textStyle="bold" />

        <!-- Live Bridge Status Banner -->
        <LinearLayout
            android:id="@+id/statusCard"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="16dp"
            android:background="#F1F5F9"
            android:orientation="vertical"
            android:padding="16dp">

            <TextView
                android:id="@+id/statusTitle"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="Not Connected"
                android:textColor="#0F172A"
                android:textSize="16sp"
                android:textStyle="bold" />

            <TextView
                android:id="@+id/statusDetail"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:layout_marginTop="4dp"
                android:text="Enter your Room ID and 6-digit pairing code below."
                android:textColor="#475569"
                android:textSize="13sp" />
        </LinearLayout>

        <!-- Active Call Readout -->
        <TextView
            android:layout_width="wrap_content"
            android:layout_height="wrap_content"
            android:layout_marginTop="16dp"
            android:text="Current Call"
            android:textColor="#64748B"
            android:textSize="12sp"
            android:textStyle="bold" />

        <TextView
            android:id="@+id/activeCallText"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="4dp"
            android:background="#FFFFFF"
            android:padding="12dp"
            android:text="Idle — waiting for calls"
            android:textColor="#0F172A"
            android:textSize="14sp" />

        <!-- Pairing Inputs -->
        <EditText
            android:id="@+id/serverUrlInput"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="16dp"
            android:hint="Server URL (https://...)"
            android:inputType="textUri" />

        <EditText
            android:id="@+id/roomIdInput"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="10dp"
            android:hint="Room ID (8 characters)"
            android:inputType="text" />

        <EditText
            android:id="@+id/pairingCodeInput"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="10dp"
            android:hint="6-digit pairing code"
            android:inputType="number" />

        <Button
            android:id="@+id/dialerRoleButton"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="16dp"
            android:text="Set as Default Phone App (Recommended)" />

        <Button
            android:id="@+id/pairButton"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="8dp"
            android:text="Pair &amp; Start Background Bridge" />

        <Button
            android:id="@+id/disconnectButton"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="8dp"
            android:backgroundTint="#DC2626"
            android:text="Disconnect Bridge"
            android:textColor="#FFFFFF"
            android:visibility="gone" />

        <!-- Live Activity Log -->
        <LinearLayout
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="20dp"
            android:gravity="center_vertical"
            android:orientation="horizontal">

            <TextView
                android:layout_width="0dp"
                android:layout_height="wrap_content"
                android:layout_weight="1"
                android:text="Live Call Activity"
                android:textColor="#0F172A"
                android:textSize="14sp"
                android:textStyle="bold" />

            <Button
                android:id="@+id/clearLogButton"
                style="?android:attr/borderlessButtonStyle"
                android:layout_width="wrap_content"
                android:layout_height="wrap_content"
                android:text="Clear"
                android:textColor="#475569"
                android:textSize="12sp" />
        </LinearLayout>

        <TextView
            android:id="@+id/activityLogText"
            android:layout_width="match_parent"
            android:layout_height="wrap_content"
            android:layout_marginTop="4dp"
            android:background="#0F172A"
            android:fontFamily="monospace"
            android:minHeight="160dp"
            android:padding="12dp"
            android:text="No bridge activity yet."
            android:textColor="#E2E8F0"
            android:textSize="11sp" />

    </LinearLayout>
</ScrollView>
`,
    },
    {
      path: 'README.md',
      label: 'README.md',
      language: 'markdown',
      description: 'Quick steps to compile and sideload the APK in Android Studio',
      content: `# DialBridge Android Agent

This Kotlin project compiles into a sideloadable Android APK that connects your phone's normal SIM calls to the DialBridge web dashboard over WebSockets — zero cloud telephony required.

## Build & Install Steps

1. Open this folder in **Android Studio** (Ladybug or newer).
2. Let Gradle sync the dependencies (\`OkHttp\`, \`Material\`, \`security-crypto\`).
3. Click **Build > Build Bundle(s) / APK(s) > Build APK(s)**.
4. Copy \`app-debug.apk\` to your Android phone and install it (allow "Install unknown apps").
5. Open **DialBridge Agent** on the phone, grant Phone permissions, and tap **Set as Default Phone App** for full Hold / Mute / Speaker / DTMF support.
6. Enter your **Room ID** and **6-digit Pairing Code** from the web controller, then tap **Pair & Start Background Bridge**.
7. Disable battery optimization for DialBridge Agent in Android Settings so it stays connected while the screen is locked.
`,
    },
  ];
}

export async function downloadAndroidProjectZip(serverUrl: string): Promise<void> {
  const zip = new JSZip();
  const files = buildAndroidProjectFiles(serverUrl);
  for (const file of files) {
    zip.file(file.path, file.content);
  }
  const blob = await zip.generateAsync({ type: 'blob' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = 'dialbridge-android-agent.zip';
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}
