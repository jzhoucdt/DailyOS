package io.dailyos.app

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import org.json.JSONArray
import org.json.JSONObject

internal class NativeOutbox(context: Context) : SQLiteOpenHelper(context, "dailyos-native.db", null, 1) {
    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL("CREATE TABLE outbox (position INTEGER PRIMARY KEY, mutation TEXT NOT NULL)")
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) = Unit

    fun read(): JSONArray {
        synchronized(DailyOSStore.lock) {
            val result = JSONArray()
            readableDatabase.query("outbox", arrayOf("mutation"), null, null, null, null, "position").use { cursor ->
                while (cursor.moveToNext()) result.put(JSONObject(cursor.getString(0)))
            }
            return result
        }
    }

    fun replace(items: JSONArray) {
        synchronized(DailyOSStore.lock) {
            val db = writableDatabase
            db.beginTransaction()
            try {
                db.delete("outbox", null, null)
                for (position in 0 until items.length()) {
                    val item = items.optJSONObject(position) ?: continue
                    db.insertOrThrow("outbox", null, ContentValues().apply {
                        put("position", position)
                        put("mutation", item.toString())
                    })
                }
                db.setTransactionSuccessful()
            } finally {
                db.endTransaction()
            }
        }
    }
}
