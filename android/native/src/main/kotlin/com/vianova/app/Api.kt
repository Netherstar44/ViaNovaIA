package com.vianova.app

import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.util.LruCache
import org.json.JSONObject
import org.json.JSONTokener
import java.io.ByteArrayOutputStream
import java.net.CookieManager
import java.net.CookiePolicy
import java.net.URI
import java.net.URL
import javax.net.ssl.HttpsURLConnection

class ApiError(val code: Int): Exception()

class Api {
    // Cookies live in memory and are never shared with the image loader or browser.
    private val cookies = CookieManager(null, CookiePolicy.ACCEPT_ORIGINAL_SERVER)
    private val cache = object : LruCache<String,Bitmap>(12 * 1024 * 1024) {
        override fun sizeOf(key: String, value: Bitmap) = value.byteCount
    }

    private fun read(conn: HttpsURLConnection, max: Int): ByteArray {
        if (conn.responseCode !in 200..299) throw ApiError(conn.responseCode)
        require(conn.contentLength <= max)
        return conn.inputStream.use { input ->
            val output = ByteArrayOutputStream()
            val buf = ByteArray(8192)
            while (true) {
                val n = input.read(buf)
                if (n < 0) break
                require(output.size() + n <= max)
                output.write(buf, 0, n)
            }
            output.toByteArray()
        }
    }

    private fun connect(url: String) = (URL(url).openConnection() as HttpsURLConnection).apply {
        instanceFollowRedirects = false
        connectTimeout = 10000
        readTimeout = 30000
        useCaches = false
    }

    fun request(path: String, body: JSONObject? = null): Any {
        require(path.startsWith("/api/"))
        val uri = URI(SITE + path)
        val conn = connect(uri.toString())
        try {
            cookies.get(uri, emptyMap()).forEach { (key, values) ->
                if (values.isNotEmpty()) conn.setRequestProperty(key, values.joinToString("; "))
            }
            conn.setRequestProperty("Accept", "application/json")
            if (body != null) {
                conn.requestMethod = "POST"
                conn.doOutput = true
                conn.setRequestProperty("Origin", SITE)
                conn.setRequestProperty("Content-Type", "application/json")
                conn.outputStream.use { it.write(body.toString().toByteArray()) }
            }
            val bytes = read(conn, 5 * 1024 * 1024)
            cookies.put(uri, conn.headerFields)
            return JSONTokener(String(bytes, Charsets.UTF_8)).nextValue()
        } finally { conn.disconnect() }
    }

    fun image(url: String): Bitmap? {
        val source = safeImage(url) ?: return null
        cache.get(source)?.let { return it }
        val conn = connect(source)
        try {
            val bytes = read(conn, 5 * 1024 * 1024)
            val opts = BitmapFactory.Options().apply { inJustDecodeBounds = true }
            BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)
            if (opts.outWidth !in 1..10000 || opts.outHeight !in 1..10000) return null
            opts.inJustDecodeBounds = false
            opts.inSampleSize = 1
            while (maxOf(opts.outWidth, opts.outHeight) / opts.inSampleSize > 1000) opts.inSampleSize *= 2
            return BitmapFactory.decodeByteArray(bytes, 0, bytes.size, opts)?.also { cache.put(source, it) }
        } finally { conn.disconnect() }
    }
}
