import ExpoModulesCore
import Foundation

/**
 漢字かな交じりの文字列を読みのカタカナへ変換する。

 以前は MeCab と IPA 辞書（約50MB）をアプリに同梱していたが、OS が持つ日本語の単語分割
 （CFStringTokenizer）で読みが取れるので、辞書を持たずに済ませる。
 トークンごとにローマ字表記を取り、カタカナへ直す。読みが取れない部分は元の文字のまま残す。
 */
public class JapaneseReadingModule: Module {
  public func definition() -> ModuleDefinition {
    Name("JapaneseReading")

    AsyncFunction("toKatakanaReading") { (text: String) -> String in
      return Self.katakanaReading(text)
    }
  }

  static func katakanaReading(_ text: String) -> String {
    let ns = text as NSString
    let cf = text as CFString
    let tokenizer = CFStringTokenizerCreate(
      nil, cf, CFRangeMake(0, ns.length), kCFStringTokenizerUnitWordBoundary, Locale(identifier: "ja") as CFLocale)
    var out = ""
    var last = 0
    while CFStringTokenizerAdvanceToNextToken(tokenizer) != [] {
      let range = CFStringTokenizerGetCurrentTokenRange(tokenizer)
      // トークンの間に挟まった文字（空白・記号など）はそのまま出す
      if range.location > last {
        out += ns.substring(with: NSRange(location: last, length: range.location - last))
      }
      last = range.location + range.length
      let attribute = CFStringTokenizerCopyCurrentTokenAttribute(tokenizer, kCFStringTokenizerAttributeLatinTranscription)
      if let latin = attribute as? String, !latin.isEmpty {
        let katakana = NSMutableString(string: latin)
        CFStringTransform(katakana, nil, kCFStringTransformLatinKatakana, false)
        out += katakana as String
      } else {
        out += ns.substring(with: NSRange(location: range.location, length: range.length))
      }
    }
    if last < ns.length {
      out += ns.substring(from: last)
    }
    return out
  }
}
