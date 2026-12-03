package expo.modules.japanesereading

import com.atilika.kuromoji.ipadic.Tokenizer
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

/**
 * 漢字かな交じりの文字列を読みのカタカナへ変換する。
 *
 * AndroidにはiOSのCFStringTokenizerに当たるOS機能がないため、kuromoji（IPA辞書）で形態素解析する。
 * 読みが辞書にない語は元の文字のまま残す。
 */
class JapaneseReadingModule : Module() {
  // 辞書の読み込みに時間がかかるため、最初に使うときまで作らない
  private val tokenizer by lazy { Tokenizer() }

  override fun definition() = ModuleDefinition {
    Name("JapaneseReading")

    AsyncFunction("toKatakanaReading") { text: String ->
      tokenizer.tokenize(text).joinToString("") { token ->
        val reading = token.reading
        if (reading.isNullOrEmpty() || reading == "*") token.surface else reading
      }
    }
  }
}
