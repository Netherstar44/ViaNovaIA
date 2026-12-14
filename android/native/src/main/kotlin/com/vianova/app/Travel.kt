package com.vianova.app

import java.net.URI
import java.text.Normalizer
import java.util.Locale

const val SITE = "https://via-nova-ia.vercel.app"
val categories = linkedMapOf("hotel" to "Alojamientos", "restaurant" to "Gastronomía",
    "recreation" to "Experiencias", "transport" to "Movilidad")

fun String.foldSearch() = Normalizer.normalize(lowercase(Locale.ROOT), Normalizer.Form.NFD)
    .replace(Regex("\\p{M}+"), "")

fun matches(text: String, query: String): Boolean {
    val haystack = text.foldSearch()
    return query.foldSearch().trim().split(Regex("\\s+")).all { haystack.contains(it) }
}

fun safeImage(value: String): String? = runCatching {
    val uri = URI(SITE).resolve(value)
    val allowed = setOf("via-nova-ia.vercel.app", "res.cloudinary.com", "images.unsplash.com", "vianova.pages.dev")
    if (value.isNotBlank() && uri.scheme == "https" && uri.host in allowed && uri.port in listOf(-1,443)
        && uri.userInfo == null && uri.path.isNotBlank() && !uri.path.startsWith("/api/")) uri.toASCIIString() else null
}.getOrNull()

fun validCoordinates(lat: Double, lon: Double) = lat in -90.0..90.0 && lon in -180.0..180.0 && (lat != 0.0 || lon != 0.0)
