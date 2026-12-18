package com.njohnsen.pickleballers

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import java.net.HttpURLConnection
import java.net.URL
import java.net.URLEncoder
import java.util.UUID

class LeagueException(message: String) : Exception(message)

/**
 * The league backend (the same one the site, the iPhone and the watch use).
 * Reads need no passcode; taps, saves and rematches need the admin or
 * scorekeeper passcode.
 */
class LeagueApi(
    private val baseUrl: String = DEFAULT_URL,
    private val passcode: String = "",
) {
    companion object {
        const val DEFAULT_URL = "https://tgrolwvczrxyaywkvhmn.supabase.co/functions/v1/league"
    }

    /** The live game. With `since`, the backend waits until it changes (or ~5 s), like the TV. */
    suspend fun getLive(since: String? = null): LiveRecord {
        var url = "$baseUrl?action=getLive&_=${System.currentTimeMillis()}"
        if (!since.isNullOrEmpty()) url += "&since=" + URLEncoder.encode(since, "UTF-8")
        val body = get(url)
        throwIfError(body)
        return try {
            LeagueJson.decodeFromString(LiveRecord.serializer(), body)
        } catch (e: Exception) {
            throw LeagueException("The league didn't answer properly. Try again.")
        }
    }

    suspend fun getLeaderboard(): List<LeaderboardRow> {
        val body = get("$baseUrl?action=getLeaderboard")
        throwIfError(body)
        return try {
            LeagueJson.decodeFromString(kotlinx.serialization.builtins.ListSerializer(LeaderboardRow.serializer()), body)
        } catch (e: Exception) {
            throw LeagueException("The league didn't answer properly. Try again.")
        }
    }

    /** "Point", "Fault" or "Undo". */
    suspend fun tap(tap: String): TapResponse = post(mapOf("action" to "liveTap", "tap" to tap, "tapId" to UUID.randomUUID().toString()))

    suspend fun save(): TapResponse = post(mapOf("action" to "liveSave"))

    suspend fun rematch(): TapResponse = post(mapOf("action" to "liveRematch"))

    private fun throwIfError(body: String) {
        if (!body.trimStart().startsWith("{")) return
        val obj = try { LeagueJson.parseToJsonElement(body) as? JsonObject } catch (e: Exception) { null } ?: return
        val error = obj["error"]?.jsonPrimitive?.contentOrNull
        if (!error.isNullOrEmpty()) throw LeagueException(error)
    }

    private suspend fun get(url: String): String = withContext(Dispatchers.IO) {
        val conn = URL(url).openConnection() as HttpURLConnection
        try {
            conn.connectTimeout = 15_000
            conn.readTimeout = 15_000
            conn.useCaches = false
            conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
    }

    private suspend fun post(fields: Map<String, String>): TapResponse = withContext(Dispatchers.IO) {
        val payload = buildJsonObject {
            fields.forEach { (k, v) -> put(k, v) }
            put("passcode", passcode)
        }.toString()
        val conn = URL(baseUrl).openConnection() as HttpURLConnection
        val body = try {
            conn.requestMethod = "POST"
            conn.connectTimeout = 15_000
            conn.readTimeout = 30_000 // a save recomputes ratings on the server
            conn.doOutput = true
            conn.setRequestProperty("Content-Type", "application/json")
            conn.outputStream.use { it.write(payload.toByteArray()) }
            conn.inputStream.bufferedReader().use { it.readText() }
        } finally {
            conn.disconnect()
        }
        val res = try {
            LeagueJson.decodeFromString(TapResponse.serializer(), body)
        } catch (e: Exception) {
            throw LeagueException("The league didn't answer properly. Try again.")
        }
        if (res.error != null) throw LeagueException(res.text ?: res.error)
        res
    }
}
