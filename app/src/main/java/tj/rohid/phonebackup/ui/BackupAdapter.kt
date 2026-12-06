package tj.rohid.phonebackup.ui

import android.annotation.SuppressLint
import android.view.LayoutInflater
import android.view.ViewGroup
import android.widget.ImageView
import androidx.recyclerview.widget.DiffUtil
import androidx.recyclerview.widget.ListAdapter
import androidx.recyclerview.widget.RecyclerView
import com.bumptech.glide.Glide
import com.bumptech.glide.load.model.GlideUrl
import com.bumptech.glide.load.model.LazyHeaders
import com.bumptech.glide.load.resource.bitmap.CenterCrop
import com.bumptech.glide.load.resource.bitmap.RoundedCorners
import tj.rohid.phonebackup.R
import tj.rohid.phonebackup.data.BackupFile
import tj.rohid.phonebackup.data.FileUtils
import tj.rohid.phonebackup.data.ThumbCache
import tj.rohid.phonebackup.databinding.ItemBackupFileBinding

class BackupAdapter(
    private val onClick: (BackupFile) -> Unit,
    private val onRestore: (BackupFile) -> Unit,
    private val onDelete: (BackupFile) -> Unit
) : ListAdapter<BackupFile, BackupAdapter.ViewHolder>(Diff) {

    private var authToken: String? = null

    @SuppressLint("NotifyDataSetChanged")
    fun setAuthToken(token: String?) {
        if (token == authToken) return
        authToken = token
        notifyDataSetChanged()
    }

    class ViewHolder(val binding: ItemBackupFileBinding) : RecyclerView.ViewHolder(binding.root)

    override fun onCreateViewHolder(parent: ViewGroup, viewType: Int): ViewHolder =
        ViewHolder(ItemBackupFileBinding.inflate(LayoutInflater.from(parent.context), parent, false))

    override fun onBindViewHolder(holder: ViewHolder, position: Int) {
        val item = getItem(position)
        val b = holder.binding
        b.name.text = item.name
        b.details.text = "${FileUtils.formatSize(item.size)}  •  ${FileUtils.formatDate(item.modifiedTime)}"
        b.root.setOnClickListener { onClick(item) }
        b.btnRestore.setOnClickListener { onRestore(item) }
        b.btnDelete.setOnClickListener { onDelete(item) }
        bindThumb(b.thumb, item)
    }

    private fun bindThumb(view: ImageView, item: BackupFile) {
        val icon = iconFor(item)
        val local = ThumbCache.file(view.context, item.id)
        val link = item.thumbnailLink
        val token = authToken
        val corners = (8 * view.resources.displayMetrics.density).toInt()
        when {
            local.exists() -> Glide.with(view)
                .load(local)
                .transform(CenterCrop(), RoundedCorners(corners))
                .placeholder(icon)
                .error(icon)
                .into(view)

            link != null && token != null && (item.isImage || item.isVideo) -> Glide.with(view)
                .load(
                    GlideUrl(
                        link,
                        LazyHeaders.Builder().addHeader("Authorization", "Bearer $token").build()
                    )
                )
                .transform(CenterCrop(), RoundedCorners(corners))
                .placeholder(icon)
                .error(icon)
                .into(view)

            else -> {
                Glide.with(view).clear(view)
                view.setImageResource(icon)
            }
        }
    }

    private fun iconFor(item: BackupFile): Int = when {
        item.isImage -> R.drawable.ic_type_image
        item.isVideo -> R.drawable.ic_type_video
        item.isAudio -> R.drawable.ic_type_audio
        item.isApk -> R.drawable.ic_type_apk
        item.isDocument -> R.drawable.ic_type_doc
        else -> R.drawable.ic_type_file
    }

    private object Diff : DiffUtil.ItemCallback<BackupFile>() {
        override fun areItemsTheSame(oldItem: BackupFile, newItem: BackupFile) = oldItem.id == newItem.id
        override fun areContentsTheSame(oldItem: BackupFile, newItem: BackupFile) = oldItem == newItem
    }
}
