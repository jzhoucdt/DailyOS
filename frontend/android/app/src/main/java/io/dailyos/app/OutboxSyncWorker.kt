package io.dailyos.app

import android.content.Context
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONArray
import org.json.JSONObject

class OutboxSyncWorker(context: Context, params: WorkerParameters) : CoroutineWorker(context, params) {
    private val client = OkHttpClient()

    override suspend fun doWork(): Result = withContext(Dispatchers.IO) {
        val prefs = DailyOSStore.prefs(applicationContext)
        val base = prefs.getString("base_url", null)?.trimEnd('/') ?: return@withContext Result.success()
        val sessionId = prefs.getString("session_id", null) ?: return@withContext Result.success()
        val batch = orderedHeads(DailyOSStore.outbox(applicationContext))
        if (batch.length() == 0) return@withContext Result.success()
        try {
            val body = JSONObject().put("mutations", batch).toString().toRequestBody("application/json".toMediaType())
            val request = Request.Builder().url("$base/api/v1/sync/push").post(body)
            val response = authenticated(applicationContext, sessionId, client, request)?.use {
                it.code to (it.body?.string() ?: "{}")
            } ?: return@withContext Result.retry()
            if (response.first !in 200..299 && response.first != 409) {
                return@withContext if (response.first >= 500 || response.first in setOf(408, 425, 429)) Result.retry() else Result.failure()
            }
            val results = JSONObject(response.second).optJSONArray("results") ?: return@withContext Result.retry()
            val submittedIds = (0 until batch.length()).mapNotNull(batch::optJSONObject)
                .map { it.optString("client_mutation_id") }.filter(String::isNotBlank).toSet()
            val acknowledged = mutableSetOf<String>()
            val versions = mutableMapOf<String, Int>()
            val terminal = mutableMapOf<String, String>()
            for (i in 0 until results.length()) {
                val item = results.optJSONObject(i) ?: continue
                val id = item.optString("client_mutation_id")
                if (id !in submittedIds) continue
                when (item.optString("status")) {
                    "applied", "duplicate" -> {
                        acknowledged += id
                        if (item.has("version")) versions[id] = item.optInt("version")
                    }
                    "conflict", "rejected", "invalid_entity", "invalid_op", "not_found", "mutation_id_conflict" ->
                        terminal[id] = item.optString("status")
                }
            }
            val retry = synchronized(DailyOSStore.lock) {
                if (sessionId != prefs.getString("session_id", null)) return@withContext Result.success()
                val queue = DailyOSStore.outbox(applicationContext)
                val remaining = JSONArray()
                val entityVersions = (0 until batch.length()).mapNotNull(batch::optJSONObject).mapNotNull { sent ->
                    versions[sent.optString("client_mutation_id")]?.let { entityKey(sent) to it }
                }.toMap()
                for (i in 0 until queue.length()) {
                    val item = queue.optJSONObject(i) ?: continue
                    if (item.optString("client_mutation_id") in acknowledged) continue
                    terminal[item.optString("client_mutation_id")]?.let { item.put("status", it) }
                    entityVersions[entityKey(item)]?.let { item.put("base_version", it) }
                    remaining.put(item)
                }
                DailyOSStore.saveOutbox(applicationContext, remaining)
                orderedHeads(remaining).length() > 0
            }
            if (retry) Result.retry() else Result.success()
        } catch (_: Exception) { Result.retry() }
    }

    private fun orderedHeads(queue: JSONArray): JSONArray {
        val heads = mutableListOf<JSONObject>()
        val seen = mutableSetOf<String>()
        for (i in 0 until queue.length()) {
            val item = queue.optJSONObject(i) ?: continue
            val key = entityKey(item)
            if (seen.add(key) && item.optString("status", "pending") == "pending") heads += item
            if (heads.size == 50) break
        }
        return JSONArray(heads)
    }

    private fun entityKey(item: JSONObject) = "${item.optString("entity_type")}:${item.optString("entity_id")}"

    companion object {
        private val refreshLock = Any()

        fun authenticated(context: Context, sessionId: String, client: OkHttpClient, request: Request.Builder): okhttp3.Response? {
            val prefs = DailyOSStore.prefs(context)
            if (sessionId != prefs.getString("session_id", null)) return null
            val original = prefs.getString("access_token", null) ?: return null
            fun send(token: String) = client.newCall(request.header("Authorization", "Bearer $token").build()).execute()
            val response = send(original)
            if (response.code != 401) return response
            response.close()
            val token = synchronized(refreshLock) {
                if (sessionId != prefs.getString("session_id", null)) return null
                val latest = prefs.getString("access_token", null) ?: return null
                if (latest != original) return@synchronized latest
                val refresh = prefs.getString("refresh_token", null) ?: return null
                val base = prefs.getString("base_url", null)?.trimEnd('/') ?: return null
                val body = JSONObject().put("refresh_token", refresh).toString().toRequestBody("application/json".toMediaType())
                val rotation = Request.Builder().url("$base/api/v1/auth/refresh").post(body).build()
                client.newCall(rotation).execute().use {
                    if (!it.isSuccessful) return null
                    val result = JSONObject(it.body?.string() ?: return null)
                    val accessToken = result.optString("access_token").takeIf(String::isNotBlank) ?: return null
                    val refreshToken = result.optString("refresh_token").takeIf(String::isNotBlank) ?: return null
                    synchronized(DailyOSStore.lock) {
                        if (sessionId != prefs.getString("session_id", null)) return null
                        if (refresh != prefs.getString("refresh_token", null)) {
                            prefs.getString("access_token", null) ?: return null
                        } else {
                            prefs.edit().putString("access_token", accessToken).putString("refresh_token", refreshToken)
                                .putString("previous_refresh_token", prefs.getString("previous_refresh_token", null) ?: refresh).commit()
                            accessToken
                        }
                    }
                }
            }
            return send(token)
        }

        fun enqueue(context: Context) {
            val constraints = Constraints.Builder().setRequiredNetworkType(NetworkType.CONNECTED).build()
            val request = OneTimeWorkRequestBuilder<OutboxSyncWorker>().setConstraints(constraints).build()
            WorkManager.getInstance(context).enqueueUniqueWork("dailyos_outbox_sync", ExistingWorkPolicy.KEEP, request)
        }
    }
}
