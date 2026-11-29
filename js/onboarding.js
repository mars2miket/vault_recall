/**
 * onboarding.js — classic script.
 * Handles first-run sample data and the hint card.
 */
(function () {
  'use strict';

  var SAMPLE_DATA = {
    en: [
      ["LLM (Large Language Model)", "An AI model trained on massive amounts of text to understand and generate human language."],
      ["Prompt Engineering", "Crafting clear instructions, context, and constraints to guide an AI toward accurate outputs."],
      ["RAG (Retrieval-Augmented Generation)", "Connecting an AI model to external documents or databases so answers stay grounded in verified facts."],
      ["Context Window", "The maximum amount of text an AI model can read and remember at one time during a conversation."],
      ["Hallucination", "When an AI generates confident-sounding information that is factually false or fabricated."],
      ["Embeddings", "Numerical representations of text that allow systems to search and compare content by meaning rather than exact keywords."],
      ["Fine-Tuning", "Training a pre-built AI model further on specialized data to adapt it for a specific domain or task."],
      ["Token", "The basic unit of text—roughly three-quarters of a word—that an AI model processes and bills by."],
      ["Temperature", "A setting that controls how predictable or creative an AI's responses are."],
      ["AI Agent", "An autonomous AI system capable of planning steps, using external tools, and completing tasks on its own."]
    ],
    vi: [
      ["LLM (Mô hình ngôn ngữ lớn)", "Mô hình AI được huấn luyện trên lượng văn bản khổng lồ để hiểu và tạo ra ngôn ngữ tự nhiên."],
      ["Prompt Engineering (Kỹ thuật đặt câu lệnh)", "Xây dựng hướng dẫn, ngữ cảnh và ràng buộc rõ ràng để định hướng AI tạo ra kết quả chính xác."],
      ["RAG (Tạo sinh tăng cường truy xuất)", "Kết nối mô hình AI với tài liệu hoặc cơ sở dữ liệu bên ngoài để câu trả lời bám sát thông tin thực tế."],
      ["Context Window (Cửa sổ ngữ cảnh)", "Lượng văn bản tối đa mà mô hình AI có thể đọc và ghi nhớ cùng lúc trong một cuộc hội thoại."],
      ["Hallucination (Ảo giác AI)", "Hiện tượng AI tạo ra thông tin nghe có vẻ thuyết phục nhưng sai sự thật hoặc bịa đặt."],
      ["Embeddings (Vector nhúng)", "Biểu diễn số học của văn bản giúp hệ thống tìm kiếm và so sánh nội dung theo ngữ nghĩa thay vì từ khóa chính xác."],
      ["Fine-Tuning (Tinh chỉnh mô hình)", "Huấn luyện bổ sung một mô hình AI có sẵn bằng dữ liệu chuyên biệt để phù hợp với một lĩnh vực hoặc tác vụ cụ thể."],
      ["Token (Đơn vị mã hóa)", "Đơn vị văn bản cơ bản—tương đương khoảng ba phần tư một từ—mà mô hình AI dùng để xử lý và tính phí."],
      ["Temperature (Nhiệt độ sáng tạo)", "Tham số điều chỉnh mức độ ổn định hay sáng tạo trong câu trả lời của AI."],
      ["AI Agent (Tác nhân AI)", "Hệ thống AI tự chủ có khả năng lập kế hoạch, sử dụng công cụ bên ngoài và tự hoàn thành các tác vụ."]
    ]
  };


  function initOnboarding() {
    seedSampleData();
    initHintCard();
  }

  // ─── Sample data seed ────────────────────────────────────────────────────
  function seedSampleData() {
    try {
      if (window.storage.get('onboarded')) return;

      var existingRows = window.getState().rows || [];
      var hasRealData = existingRows.some(function (r) {
        return (r.a && r.a.trim()) || (r.b && r.b.trim());
      });
      
      if (hasRealData) {
        window.storage.set('onboarded', true);
        return;
      }

      var lang = document.documentElement.getAttribute('data-lang') || 'en';
      var sample = SAMPLE_DATA[lang] || SAMPLE_DATA.en;

      var rows = sample.map(function (pair) {
        return { a: pair[0] || '', b: pair[1] || '' };
      });

            // Update state directly. main.js will persist it via the subscriber.
      window.setState({ rows: rows });
      window.storage.set('onboarded', true);

      if (typeof window.__gridRerender__ === 'function') {
        window.__gridRerender__();
      }
    } catch (err) {
      console.warn('[onboarding] seed failed:', err);
    }
  }

    // ─── Hint card ───────────────────────────────────────────────────────────
  function initHintCard() {
    var hint = document.getElementById('onboarding-hint');
    if (!hint) return;

    var hintHTML = hint.outerHTML;
    var hintParent = hint.parentNode;
    var anchor = hintParent.querySelector('.view-switch');

    function applyHintVisibility() {
      var dismissed = !!window.storage.get('hintDismissed');
      var existing = document.getElementById('onboarding-hint');

      if (dismissed && existing) {
        existing.remove();
      } else if (!dismissed && !existing) {
        var temp = document.createElement('div');
        temp.innerHTML = hintHTML;
        var fresh = temp.firstElementChild;
        if (anchor && anchor.parentNode === hintParent) {
          hintParent.insertBefore(fresh, anchor);
        } else {
          hintParent.appendChild(fresh);
        }
        if (window.__i18n__ && window.__i18n__.apply) {
          window.__i18n__.apply(window.__i18n__.get());
        }
      }
    }

    // Event Delegation: catch the click on the parent container
    hintParent.addEventListener('click', function(e) {
      if (e.target && e.target.id === 'onboarding-dismiss') {
        var currentHint = document.getElementById('onboarding-hint');
        if (currentHint) currentHint.remove();
        window.storage.set('hintDismissed', true);
      }
    });

    window.__onboardingShow__ = applyHintVisibility;
    applyHintVisibility();
  }

  window.initOnboarding = initOnboarding;
})();