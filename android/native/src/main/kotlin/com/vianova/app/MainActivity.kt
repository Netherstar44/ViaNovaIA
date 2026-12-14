package com.vianova.app

import android.app.Activity
import android.os.Bundle
import android.graphics.*
import android.graphics.drawable.GradientDrawable
import android.view.*
import android.view.animation.PathInterpolator
import android.widget.*
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.text.InputType
import android.text.InputFilter
import android.text.TextWatcher
import android.text.Editable
import android.provider.Settings
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.Executors

class MainActivity : Activity() {
    private val dark get() = resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK == Configuration.UI_MODE_NIGHT_YES
    private val paper get() = Color.parseColor(if (dark) "#101318" else "#FAF9F5")
    private val ink get() = Color.parseColor(if (dark) "#F8F7F4" else "#161B22")
    private val secondary get() = Color.parseColor(if (dark) "#BEC5CD" else "#555E68")
    private val line get() = Color.parseColor(if (dark) "#373C45" else "#E3E2DB")
    private val gold = Color.rgb(255,191,0)
    private val accent get() = if (dark) gold else Color.rgb(132,91,0)
    private lateinit var root: LinearLayout
    private lateinit var body: LinearLayout
    private lateinit var scroll: ScrollView
    private lateinit var bar: LinearLayout
    private val io = Executors.newFixedThreadPool(3)
    private val photos = Executors.newFixedThreadPool(3)
    private var api = Api()
    private var user: JSONObject? = null
    @Volatile private var generation = 0
    private var tab = 0
    private var child = false
    private var category = "hotel"
    private var search = ""
    private val history = mutableListOf<Pair<String,String>>()
    private val catalog = mutableMapOf<String,List<JSONObject>>()

    private val guides by lazy { JSONArray(assets.open("guides.json").bufferedReader().use { it.readText() }) }

    private fun dp(n: Int) = (n * resources.displayMetrics.density).toInt()
    private fun shape(fill: Int, radius: Int = 14) = GradientDrawable().apply {
        setColor(fill); cornerRadius = dp(radius).toFloat()
    }
    private fun column() = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL }
    private fun row() = LinearLayout(this).apply { gravity = Gravity.CENTER_VERTICAL }
    private fun LinearLayout.put(view: View, top: Int = 0, height: Int = -2, weight: Float = 0f) {
        val width = if (orientation == LinearLayout.VERTICAL) -1 else if (weight > 0) 0 else -2
        addView(view, LinearLayout.LayoutParams(width, if (height > 0) dp(height) else height, weight).apply {
            topMargin = dp(top)
        })
    }
    private fun label(value: String, size: Int = 15, color: Int = ink, bold: Boolean = false) =
        TextView(this).apply {
            text = value; textSize = size.toFloat(); setTextColor(color)
            if (bold) typeface = Typeface.DEFAULT_BOLD
            setLineSpacing(dp(2).toFloat(), 1f)
        }
    private fun button(value: String, primary: Boolean = false, click: () -> Unit) = Button(this).apply {
        text = value; textSize = 14f; isAllCaps = false; typeface = Typeface.DEFAULT_BOLD
        setTextColor(if (primary) Color.BLACK else ink)
        background = android.graphics.drawable.RippleDrawable(
            android.content.res.ColorStateList.valueOf(0x33888888), shape(if (primary) gold else Color.TRANSPARENT), shape(Color.WHITE))
        minWidth = 0; minimumWidth = 0; minHeight = dp(48); minimumHeight = dp(48)
        setPadding(dp(10),dp(8),dp(10),dp(8)); setOnClickListener { click() }
    }
    private fun input(prompt: String, secret: Boolean = false) = EditText(this).apply {
        hint = prompt; contentDescription = prompt; setHintTextColor(secondary); setTextColor(ink)
        setSingleLine(); textSize = 16f; isSaveEnabled = false
        if (secret) inputType = InputType.TYPE_CLASS_TEXT or InputType.TYPE_TEXT_VARIATION_PASSWORD
        background = shape(paper, 12).apply { setStroke(dp(1), secondary) }
        setPadding(dp(14),dp(12),dp(14),dp(12)); minimumHeight = dp(50)
    }
    private fun LinearLayout.rule() { put(View(context).apply { setBackgroundColor(line) }, 10, 1) }
    private fun LinearLayout.link(title: String, detail: String = "", click: () -> Unit) {
        val names = column().apply {
            put(label(title, 16, ink, true))
            if (detail.isNotEmpty()) put(label(detail, 13, secondary), 3)
        }
        put(row().apply {
            minimumHeight = dp(54)
            put(names, weight = 1f); put(label("  ›", 25, accent))
            setOnClickListener { click() }; isFocusable = true
        }, 6)
        rule()
    }
    private fun web(path: String) {
        require(path.startsWith("/") && !path.startsWith("//"))
        browse(Uri.parse(SITE + path))
    }
    private fun browse(uri: Uri) {
        try { startActivity(Intent(Intent.ACTION_VIEW, uri)) }
        catch (_: android.content.ActivityNotFoundException) { toast("Instala un navegador para abrir el enlace.") }
    }
    private fun toast(text: String) = Toast.makeText(this, text, Toast.LENGTH_LONG).show()
    private fun <T> load(box: LinearLayout, work: (Api) -> T, retry: Button? = null, done: (T) -> Unit) {
        val epoch = generation
        val client = api
        val loader = ProgressBar(this).apply { contentDescription = "Cargando" }
        box.put(loader, 14, 36)
        io.execute {
            val result = runCatching { work(client) }
            runOnUiThread {
                if (epoch != generation || isDestroyed || isFinishing) return@runOnUiThread
                box.removeView(loader)
                result.onSuccess(done).onFailure {
                    val message = when ((it as? ApiError)?.code) {
                        401 -> "Revisa tus datos de acceso o vuelve a iniciar sesión."
                        429 -> "Hay demasiadas solicitudes. Inténtalo más tarde."
                        400, 403, 409 -> "Revisa los datos y los permisos de tu cuenta."
                        else -> "No se pudo completar la solicitud. Comprueba tu conexión."
                    }
                    box.put(label(message, 14, secondary),12)
                    if (retry != null) retry.isEnabled = true else box.put(button("Volver a cargar") { show(tab) })
                }
            }
        }
    }
    private fun picture(url: String, height: Int, parent: LinearLayout = body) {
        if (safeImage(url) == null) return
        val pic = ImageView(this).apply {
            background = shape(line); clipToOutline = true; scaleType = ImageView.ScaleType.CENTER_CROP
        }
        parent.put(pic, 12, height)
        val epoch = generation
        val client = api
        photos.execute {
            if (epoch != generation) return@execute
            val bitmap = runCatching { client.image(url) }.getOrNull()
            runOnUiThread {
                if (epoch == generation) {
                    if (bitmap != null) pic.setImageBitmap(bitmap) else pic.visibility = View.GONE
                }
            }
        }
    }

    private data class Session(
        val api: Api, val user: JSONObject?, val history: List<Pair<String,String>>,
        val category: String, val search: String
    )

    override fun onRetainNonConfigurationInstance(): Any =
        Session(api, user, history.toList(), category, search)

    override fun onCreate(state: Bundle?) {
        super.onCreate(state)
        (lastNonConfigurationInstance as? Session)?.let {
            api = it.api
            user = it.user
            history.addAll(it.history)
            category = it.category
            search = it.search
        }
        root = column().apply {
            setBackgroundColor(paper)
            setOnApplyWindowInsetsListener { v, insets ->
                @Suppress("DEPRECATION")
                v.setPadding(insets.systemWindowInsetLeft, insets.systemWindowInsetTop, insets.systemWindowInsetRight, insets.systemWindowInsetBottom)
                insets
            }
        }
        setContentView(root)
        @Suppress("DEPRECATION")
        if (dark) window.decorView.systemUiVisibility = 0
        if (state == null && Settings.Global.getFloat(contentResolver, Settings.Global.ANIMATOR_DURATION_SCALE, 1f) > 0f) splash()
        else shell(state?.getInt("tab") ?: 0)
    }
    private fun splash() {
        val stage = column().apply { gravity = Gravity.CENTER }
        root.put(stage, weight = 1f)
        val art = FrameLayout(this)
        val halo = View(this).apply {
            background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM, intArrayOf(0x50FFBF00,0x18FFBF00,0x00FFBF00)).apply {
                gradientType = GradientDrawable.RADIAL_GRADIENT; gradientRadius = dp(132).toFloat()
            }
        }
        val mark = ImageView(this).apply { setImageResource(R.drawable.vianova_mark) }
        art.addView(halo)
        art.addView(mark,FrameLayout.LayoutParams(dp(178),dp(178),Gravity.CENTER))
        stage.put(art, height = 246)
        val word = row().apply { gravity = Gravity.CENTER }
        stage.put(word)
        val ease = PathInterpolator(.23f,1f,.32f,1f)
        fun enter(v: View, y: Int, scale: Float, delay: Long, ms: Long) {
            v.alpha = 0f; v.translationY = dp(y).toFloat(); v.scaleX = scale; v.scaleY = scale
            stage.postOnAnimation {
                v.animate().alpha(1f).translationY(0f).scaleX(1f).scaleY(1f).setInterpolator(ease)
                    .setStartDelay(delay).setDuration(ms).start()
            }
        }
        enter(halo,0,.82f,0,900); enter(mark,18,.965f,70,520)
        word.contentDescription = "VIANova"
        "VIANova".forEachIndexed { i, c ->
            val letter = label(c.toString(),31,if (i < 3) accent else ink,true)
            word.put(letter); enter(letter,16,1f,250L + 34*i,320)
        }
        stage.postOnAnimation {
            stage.animate().alpha(0f).setStartDelay(950).setDuration(220).withEndAction {
                if (!isDestroyed && !isFinishing) shell(0)
            }.start()
        }
    }
    private fun shell(initial: Int) {
        root.removeAllViews()
        body = column().apply { setPadding(dp(20),dp(18),dp(20),dp(32)) }
        scroll = ScrollView(this).apply { addView(body); isFillViewport = true }
        root.put(scroll,weight = 1f)
        root.put(View(this).apply { setBackgroundColor(line) },height=1)
        bar = row()
        root.put(bar, height = 68)
        show(initial)
    }
    private fun page(title: String, nested: Boolean = false) {
        generation++; child = nested; draft = null
        body.removeAllViews(); scroll.scrollTo(0,0)
        if (nested) body.put(button("‹   Volver") { show(tab) }.apply { gravity = Gravity.START or Gravity.CENTER_VERTICAL })
        body.put(label(title,27,ink,true))
        bar.removeAllViews()
        listOf("Inicio","Explorar","IA","Social","Cuenta").forEachIndexed { i, text ->
            bar.put(button(text) { show(i) }.apply {
                textSize = 12f; setPadding(0,0,0,0); isSelected = i == tab
                setTextColor(if (isSelected) accent else secondary)
                setCompoundDrawablesWithIntrinsicBounds(0, listOf(R.drawable.home,R.drawable.explore,R.drawable.ai,R.drawable.social,R.drawable.account)[i],0,0)
                compoundDrawableTintList = android.content.res.ColorStateList.valueOf(currentTextColor)
                compoundDrawablePadding = dp(4)
            },height=64,weight=1f)
        }
    }
    private fun show(index: Int) {
        tab = index
        when (tab) { 0 -> home(); 1 -> explore(); 2 -> assistant(); 3 -> social(); else -> account() }
    }
    @Deprecated("Legacy Android back callback")
    override fun onBackPressed() {
        if (child) show(tab) else if (tab != 0) show(0) else finish()
    }
    override fun onSaveInstanceState(out: Bundle) { super.onSaveInstanceState(out); out.putInt("tab",tab) }
    override fun onDestroy() {
        generation++; io.shutdownNow(); photos.shutdownNow(); super.onDestroy()
    }

    private fun home() {
        page("VIANova")
        val cover = FrameLayout(this).apply {
            background = shape(line,20); clipToOutline = true
            addView(ImageView(context).apply {
                setImageResource(R.drawable.cocora); scaleType = ImageView.ScaleType.CENTER_CROP
            },FrameLayout.LayoutParams(-1,-1))
            addView(View(context).apply { background = GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,
                intArrayOf(0,0xDE0B1511.toInt())) })
            val copy = column().apply {
                setPadding(dp(18),0,dp(18),dp(18))
                put(label("Valle de Cocora · Quindío",13,Color.WHITE))
                put(label("Planifica tu viaje con VIANova",27,Color.WHITE,true),6)
                put(button("Planear con IA",true) { show(2) },16)
            }
            addView(copy, FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM))
        }
        body.put(cover,16,264)
        body.put(label("Explora Colombia",21,ink,true),24)
        categories.forEach { (code,title) -> body.link(title) { category = code; search = ""; show(1) } }
        body.put(label("Guías de viaje",21,ink,true),22)
        for (i in 0 until guides.length()) {
            val article = guides.getJSONObject(i)
            body.link(article.getString("h1").substringBefore(':')) { guide(article) }
        }
    }

    private fun guide(data: JSONObject) {
        page(data.getString("h1"),true)
        body.put(label(data.getString("intro"),16,secondary),14)
        val sections = data.getJSONArray("sections")
        for (i in 0 until sections.length()) {
            val part = sections.getJSONObject(i)
            body.put(label(part.getString("heading"),20,ink,true),24)
            for (key in listOf("paragraphs","bullets")) {
                val rows = part.optJSONArray(key) ?: continue
                for (j in 0 until rows.length()) body.put(label((if(key == "bullets") "•  " else "") + rows.getString(j)),12)
            }
        }
        val faq = data.getJSONArray("faqs")
        for (i in 0 until faq.length()) {
            val q = faq.getJSONObject(i)
            body.put(label(q.getString("question"),17,ink,true),20)
            body.put(label(q.getString("answer"),15,secondary),8)
        }
    }

    private fun explore() {
        page("Explorar")
        val field = input("Buscar en esta categoría").apply { setText(search); setSelection(search.length) }
        body.put(field,14)
        val tabs = row()
        var selected: Button? = null
        for ((code,title) in categories) {
            val item = button(title) { category = code; search = ""; explore() }.apply {
                isSelected = code == category
                if (isSelected) {
                    setTextColor(accent)
                    background = android.graphics.drawable.LayerDrawable(arrayOf(
                        android.graphics.drawable.ColorDrawable(gold),
                        android.graphics.drawable.ColorDrawable(paper)
                    )).apply { setLayerInset(1,0,0,0,dp(2)) }
                }
            }
            if (category == code) selected = item
            tabs.put(item)
        }
        val strip = HorizontalScrollView(this).apply { addView(tabs); isHorizontalScrollBarEnabled = false }
        body.put(strip,12)
        strip.post { strip.scrollTo(selected?.left ?: 0,0) }
        val list = column()
        body.put(list,12)
        fun render(items: List<JSONObject>) {
            list.removeAllViews()
            val results = items.filter { matches(it.optString("name")+" "+it.optString("description"),search) }
            if (results.isEmpty()) list.put(label(if (items.isEmpty()) "Sin publicaciones en esta categoría." else "No hay coincidencias. Prueba otro nombre.",15,secondary),18)
            var offset = 0
            fun more() {
                val batch = results.drop(offset).take(8)
                batch.forEach { item ->
                    val title = item.optString("name")
                    val card = column()
                    list.put(card)
                    picture(item.optString("imageUrl"),164,card)
                    card.link(title, item.optString("description").take(92)) { detail(item) }
                    card.setOnClickListener { detail(item) }
                }
                offset += batch.size
                if (offset < results.size) {
                    val next = button("Mostrar más") {}
                    next.setOnClickListener { list.removeView(next); more() }
                    list.put(next,12)
                }
            }
            more()
            list.put(button("Actualizar catálogo") { catalog.remove(category); explore() },16)
        }
        field.addTextChangedListener(object: TextWatcher {
            override fun beforeTextChanged(s: CharSequence?,start: Int,count: Int,after: Int) {}
            override fun onTextChanged(s: CharSequence?,start: Int,before: Int,count: Int) {}
            override fun afterTextChanged(s: Editable?) { search = s.toString(); catalog[category]?.let { render(it) } }
        })
        val code = category
        val existing = catalog[code]
        if (existing != null) render(existing)
        else load(list,{ client ->
            val data = (client.request("/api/services?category=$code") as JSONObject).getJSONArray("services")
            List(data.length()) { data.getJSONObject(it) }
        }) { catalog[code] = it; render(it) }
    }

    private fun detail(place: JSONObject) {
        val name = place.optString("name")
        page(name,true)
        picture(place.optString("imageUrl"),218)
        if (place.optBoolean("responsibleVerified")) body.put(label("Responsable verificado",14,accent,true),14)
        if (!place.isNull("description")) body.put(label(place.optString("description"),16),16)
        val lat = place.optDouble("locationLat")
        val lon = place.optDouble("locationLng")
        if (validCoordinates(lat,lon)) body.put(button("Cómo llegar",true) {
            browse(Uri.parse("https://www.google.com/maps/search/?api=1&query=$lat,$lon"))
        },18)
        body.link("Consultar a VIANova IA") { show(2); draft?.setText("Quiero visitar $name. ¿Qué me recomiendas?") }
        val slug = Uri.encode(place.optString("id"))
        val media = place.optJSONArray("media") ?: JSONArray()
        val types = (0 until media.length()).map { media.optJSONObject(it)?.optString("type") }
        if ("3d_model" in types) body.link("Ver modelo 3D", "Abrir visor web") { web("/?lugar=$slug&visor=3d") }
        if ("360_image" in types) body.link("Recorrido 360°", "Abrir visor web") { web("/?lugar=$slug&visor=360") }
        body.link("Abrir ficha completa", "Fotos, recorridos y servicios en la web") { web("/?lugar=$slug") }
        val related = catalog[category].orEmpty().filter { it != place }.take(3)
        if (related.isNotEmpty()) body.put(label("También te puede gustar",20,ink,true),24)
        related.forEach { other -> body.link(other.optString("name")) { detail(other) } }
    }

    private var draft: EditText? = null
    private fun assistant() {
        page("VIANova IA")
        body.put(label("Asistente de viaje",15,secondary),4)
        val messages = column()
        body.put(messages,16)
        val field = input("Pregunta por una ruta o un destino")
        draft = field
        fun bubble(role: String, text: String) {
            messages.put(label(if (role == "user") "Tú" else "VIANova IA",13,accent,true),14)
            messages.put(label(text,16),4)
        }
        history.forEach { bubble(it.first,it.second) }
        if (history.isEmpty()) for (text in listOf("Armar una ruta de tres días","Buscar alojamiento","Probar la gastronomía local")) {
            messages.link(text) { field.setText(text); field.requestFocus(); field.setSelection(text.length) }
        }
        body.put(field,20)
        val send = button("Enviar mensaje",true) {}
        body.put(send,10)
        send.setOnClickListener {
            val message = field.text.toString().trim()
            if (message.isBlank()) return@setOnClickListener
            val context = JSONArray()
            history.takeLast(14).forEach { context.put(JSONObject().put("role",it.first).put("content",it.second)) }
            val payload = JSONObject().put("message",message).put("language","es").put("history",context)
                .put("username",user?.optString("username") ?: "anon").put("role",user?.optString("role") ?: "traveler")
            if (history.isEmpty()) messages.removeAllViews()
            bubble("user",message)
            send.isEnabled = false
            load(body,{ (it.request("/api/chat",payload) as JSONObject).getString("reply") }, send) { reply ->
                history.add("user" to message); history.add("assistant" to reply)
                field.text.clear(); bubble("assistant",reply); send.isEnabled = true
                scroll.post { scroll.fullScroll(View.FOCUS_DOWN) }
            }
        }
    }
    private fun social() {
        page("ViaSocial")
        val publish = button(if (user == null) "Iniciar sesión para publicar" else "Publicar",true) {
            if (user == null) login() else composePost()
        }
        body.put(publish,14)
        val list = column()
        body.put(list,12)
        fun fetch(cursor: String) {
            val suffix = if (cursor.isBlank()) "" else "&before=" + Uri.encode(cursor)
            load(list,{ it.request("/api/social/posts?limit=12$suffix") as JSONArray }) { posts ->
                if (posts.length() == 0) list.put(label(if (cursor.isEmpty()) "Aún no hay publicaciones." else "Estás al día.",15,secondary),16)
                for (i in 0 until posts.length()) {
                    val post = posts.getJSONObject(i)
                    list.put(label(post.optString("authorName",post.optString("authorUsername")),17,ink,true),20)
                    if (!post.isNull("content")) list.put(label(post.optString("content")),8)
                    if (post.optString("mediaType") == "image") picture(post.optString("mediaUrl"),192,list)
                    else if (!post.isNull("mediaUrl")) list.put(button("Ver multimedia en ViaSocial") { web("/social") })
                    list.put(label("${post.optInt("likesCount")} me gusta   ·   ${post.optInt("commentsCount")} comentarios",13,secondary),12)
                    if (!post.isNull("id")) list.put(button("Ver comentarios") {
                        thread(postId = post.getString("id"))
                    },6)
                    list.rule()
                }
                if (posts.length() == 12) {
                    val next = button("Más publicaciones") {}
                    next.setOnClickListener { list.removeView(next); fetch(posts.getJSONObject(11).getString("createdAt")) }
                    list.put(next,12)
                }
            }
        }
        fetch("")
    }

    private fun composePost() {
        page("Nueva publicación",true)
        val caption = input("Comparte una experiencia de viaje").apply {
            setSingleLine(false); minLines = 4; maxLines = 8; gravity = Gravity.TOP
            filters = arrayOf(InputFilter.LengthFilter(2200))
        }
        body.put(caption,18)
        val submit = button("Publicar",true) {}
        body.put(submit,12)
        submit.setOnClickListener {
            val text = caption.text.toString().trim()
            if (text.isEmpty()) { caption.error = "Escribe tu publicación"; return@setOnClickListener }
            submit.isEnabled = false
            load(body,{ it.request("/api/social/posts", JSONObject().put("content",text)) }, submit) { toast("Publicado"); show(3) }
        }
        body.link("Añadir fotos, vídeo, 3D o 360°","Abrir el editor web") { web("/social") }
    }

    private fun rides(current: JSONObject) {
        page("Historial de viajes",true)
        val role = if (current.optString("role") == "taxi") "taxi" else "traveler"
        val username = Uri.encode(current.getString("username"))
        load(body,{ it.request("/api/rides/$role/$username") as JSONObject }) { data ->
            val rows = data.optJSONArray("history") ?: JSONArray()
            val active = data.optJSONObject("activeRide")
            fun item(ride: JSONObject) {
                body.put(label(ride.optString("destinationAddress").takeUnless { ride.isNull("destinationAddress") }
                    ?: "Destino sin registrar",17,ink,true),16)
                if (!ride.isNull("originAddress")) body.put(label("Desde " + ride.optString("originAddress"),14,secondary),5)
                val status = when (ride.optString("status")) {
                    "completed" -> "Completado"
                    "cancelled", "canceled" -> "Cancelado"
                    "pending" -> "Pendiente"
                    "accepted" -> "Aceptado"
                    "in_progress" -> "En curso"
                    else -> "Ver estado en la web"
                }
                body.put(label(status,14,accent,true),6)
                body.rule()
            }
            if (active != null) {
                body.put(label("Viaje activo",19,ink,true),20)
                item(active)
            }
            if (rows.length() > 0) body.put(label("Anteriores",19,ink,true),20)
            else if (active == null) body.put(label("Todavía no tienes viajes."),18)
            for (i in 0 until rows.length()) rows.optJSONObject(i)?.let { item(it) }
            body.link("Reseñas y detalles","Abrir en la web") { web("/ride-history") }
        }
    }

    private fun conversations() {
        page("Mensajes",true)
        load(body,{ (it.request("/api/social/messages/conversations") as JSONObject).getJSONArray("conversations") }) { rows ->
            if (rows.length() == 0) body.put(label("Todavía no tienes conversaciones."),18)
            for (i in 0 until rows.length()) {
                val row = rows.optJSONObject(i) ?: continue
                val other = row.optString("username")
                val unread = row.optInt("unread")
                val badge = if (unread > 0) " · $unread sin leer" else ""
                body.link(row.optString("name",other) + badge,row.optString("lastMessage").take(90)) {
                    thread(other = other)
                }
            }
        }
    }

    private fun thread(other: String? = null, postId: String? = null) {
        val direct = other != null
        val path = if (direct) "/api/social/messages/" + Uri.encode(other)
            else "/api/social/posts/" + Uri.encode(postId) + "/comments"
        val key = if (direct) "messages" else "comments"
        page(if (direct) "@$other" else "Comentarios",true)
        if (direct) body.link("Todas las conversaciones") { conversations() }
        load(body,{ (it.request(path) as JSONObject).getJSONArray(key) }) { rows ->
            if (rows.length() == 0) body.put(label(if (direct) "Sin mensajes." else "Aún no hay comentarios."),16)
            for (i in 0 until rows.length()) {
                val row = rows.optJSONObject(i) ?: continue
                val author = row.optString(if (direct) "sender" else "username")
                val mine = author == user?.optString("username")
                body.put(label(if (mine) "Tú" else "@$author",14,if (mine) accent else secondary,true),16)
                body.put(label(row.optString("content")),4)
            }
            if (user == null) {
                body.put(button("Iniciar sesión para comentar") { login() },16)
                return@load
            }
            val field = input(if (direct) "Escribe un mensaje" else "Añade un comentario").apply {
                setSingleLine(false)
                maxLines = 5
                filters = arrayOf(InputFilter.LengthFilter(if (direct) 2000 else 1000))
            }
            body.put(field,20)
            val send = button(if (direct) "Enviar" else "Comentar",true) {}
            body.put(send,10)
            send.setOnClickListener {
                val text = field.text.toString().trim()
                if (text.isEmpty()) { field.error = "Escribe algo primero"; return@setOnClickListener }
                val payload = JSONObject().put("content",text)
                if (direct) payload.put("recipientUsername",other)
                send.isEnabled = false
                load(body,{ it.request(if (direct) "/api/social/messages" else path,payload) },send) {
                    thread(other,postId)
                }
            }
            if (direct) scroll.post { scroll.fullScroll(View.FOCUS_DOWN) }
        }
    }

    private fun account() {
        page("Mi cuenta")
        val current = user
        if (current == null) {
            body.put(label("Inicia sesión para publicar y consultar tu actividad.",16,secondary),12)
            body.put(button("Iniciar sesión",true) { login() },18)
            body.put(button("Crear cuenta") { login(register = true) },8)
        } else {
            body.put(label(current.optString("name"),21,ink,true),18)
            body.put(label("@" + current.optString("username"),14,secondary),4)
            body.link("Notificaciones") {
                page("Notificaciones",true)
                load(body,{ it.request("/api/notifications") as JSONArray }) { rows ->
                    if (rows.length() == 0) body.put(label("Estás al día."),20)
                    for (i in 0 until rows.length()) {
                        val row = rows.getJSONObject(i)
                        body.put(label(row.optString("title"),16,ink,true),16)
                        body.put(label(row.optString("message"),14,secondary),5)
                        body.rule()
                    }
                }
            }
            if (current.optString("role") in categories.keys) body.link("Mi empresa","Servicios publicados") {
                page("Mi empresa",true)
                val username = Uri.encode(current.getString("username"))
                load(body,{ (it.request("/api/services/provider/$username") as JSONObject).getJSONArray("services") }) { data ->
                    for (i in 0 until data.length()) {
                        val service = data.getJSONObject(i)
                        body.link(service.optString("name"),service.optString("description")) { web("/?lugar=" + Uri.encode(service.optString("id"))) }
                    }
                    body.link("Publicar y gestionar disponibilidad","Abrir panel web") { web("/provider-dashboard") }
                }
            }
            body.link("Configuración de cuenta","Seguridad y verificación facial en la web") { web("/settings") }
            body.link("Historial de viajes") { rides(current) }
            body.link("Mensajes") { conversations() }
            body.put(button("Cerrar sesión") {
                val old = api
                api = Api(); user = null; history.clear(); draft = null; catalog.clear()
                io.execute { runCatching { old.request("/api/auth/logout",JSONObject()) } }
                show(4)
            },16)
        }
        body.link("Privacidad") { web("/privacy") }
    }

    private fun login(register: Boolean = false, challenge: String? = null) {
        page(if (challenge != null) "Verificar acceso" else if (register) "Crear cuenta" else "Iniciar sesión",true)
        val username = input("Usuario")
        val email = input("Correo electrónico")
        val password = input("Contraseña",true)
        val code = input("Código de seis cifras").apply { inputType = InputType.TYPE_CLASS_NUMBER }
        val terms = CheckBox(this).apply { text = "Acepto los términos y la política de privacidad"; setTextColor(ink) }
        if (challenge != null) body.put(code,18) else {
            body.put(username,18)
            if (register) body.put(email,12)
            body.put(password,12)
            if (register) {
                body.put(button("Consultar política de privacidad") { web("/privacy") })
                body.put(terms)
            }
        }
        val submit = button("Continuar",true) {}
        body.put(submit,20)
        val issues = column()
        body.put(issues)
        submit.setOnClickListener {
            val name = challenge ?: username.text.toString().trim()
            if (name.isBlank() || challenge == null && password.text.isEmpty()) {
                toast("Completa el usuario y la contraseña."); return@setOnClickListener
            }
            if (register && (!terms.isChecked || email.text.isBlank())) {
                toast("Revisa el correo y los términos."); return@setOnClickListener
            }
            val data = JSONObject().put("username",name)
            if (challenge != null) data.put("code",code.text.toString()) else data.put("password",password.text.toString())
            if (register) data.put("email",email.text.toString().trim()).put("acceptTerms",true)
            val path = if (challenge != null) "verify-2fa" else if (register) "register" else "login"
            submit.isEnabled = false
            val candidate = Api()
            issues.removeAllViews()
            load(issues,{ candidate.request("/api/auth/$path",data) as JSONObject }, submit) {
                password.text.clear()
                if (it.optBoolean("requires2FA")) login(challenge = it.optString("username",name))
                else if (it.optJSONObject("user") != null) {
                    api = candidate; user = it.getJSONObject("user"); history.clear(); draft = null
                    show(4)
                } else { submit.isEnabled = true; toast("No se pudo confirmar la sesión.") }
            }
        }
    }
}
