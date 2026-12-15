from __future__ import annotations

from sqlalchemy import select
from sqlalchemy.orm import Session

from .models import (
    Appointment,
    Department,
    DoctorPatientAssignment,
    LabResult,
    LabSecurityConfig,
    MedicalRecord,
    Patient,
    Prescription,
    User,
)
from .security import hash_password

DEFAULT_DEMO_PASSWORD = "Aegis@123"


# Hồ sơ nhân khẩu học y khoa giàu dữ liệu cho 12 bệnh nhân mẫu (dùng cho cả seed mới lẫn làm giàu DB cũ)
RICH_PATIENT_PROFILES: dict[int, tuple[str, str, str, str]] = {
    # patient_id: (blood_type, allergies, chronic_conditions, insurance_code)
    1: (
        "O+",
        "Penicillin (nổi mề đay toàn thân năm 2021)",
        "Tăng huyết áp nguyên phát độ 2 · Rối loạn lipid máu",
        "DN479***1001",
    ),
    2: (
        "A+",
        "Chưa ghi nhận dị ứng thuốc / thực phẩm",
        "Rung nhĩ cơn kịch phát · Suy giáp nhẹ theo dõi",
        "DN479***1002",
    ),
    3: (
        "B+",
        "Aspirin liều cao (>325mg gây kích ứng dạ dày)",
        "Bệnh tim thiếu máu cục bộ mạn (sau stent LAD) · Đái tháo đường type 2",
        "HT379***1003",
    ),
    4: (
        "AB+",
        "Chưa ghi nhận dị ứng thuốc / thực phẩm",
        "Hở van hai lá mức độ nhẹ · Theo dõi định kỳ Tim mạch",
        "DN479***1004",
    ),
    5: (
        "O+",
        "Chưa ghi nhận dị ứng thuốc",
        "Cơ địa viêm đường hô hấp trên tái diễn theo mùa",
        "TE179***1005",
    ),
    6: (
        "A+",
        "Amoxicillin (phát ban da nhẹ sau uống)",
        "Viêm amidan quá phát độ 2",
        "TE179***1006",
    ),
    7: (
        "B+",
        "Dị ứng phấn hoa, mạt bụi nhà",
        "Hen phế quản dị ứng bậc 2 kiểm soát tốt",
        "TE179***1007",
    ),
    8: (
        "O-",
        "NSAIDs / Ibuprofen (khó thở nhẹ, co thắt phế quản)",
        "Giai đoạn trầm cảm mức độ vừa (hồ sơ bảo mật cao)",
        "DN479***1008",
    ),
    9: (
        "A-",
        "Chưa ghi nhận dị ứng thuốc",
        "Rối loạn lo âu lan tỏa · Rối loạn giấc ngủ",
        "DN479***1009",
    ),
    10: (
        "O+",
        "Chưa ghi nhận dị ứng thuốc",
        "Mất ngủ mạn tính do stress nghề nghiệp",
        "DN479***1010",
    ),
    11: (
        "B+",
        "Cefuroxime (ngứa nhẹ quanh miệng)",
        "Hậu phẫu cắt ruột thừa nội soi · Tăng huyết áp nhẹ",
        "DN479***1011",
    ),
    12: (
        "A+",
        "Chưa ghi nhận dị ứng thuốc",
        "Sỏi túi mật 11mm không biến chứng · Gan nhiễm mỡ độ 1",
        "DN479***1012",
    ),
}


# Nội dung bệnh án chuẩn SOAP 4 khối + 6 chỉ số sinh hiệu & BMI cho 12 hồ sơ mẫu
RICH_RECORD_CLINICAL_DATA: dict[int, tuple[str, str]] = {
    1: (
        "HA 138/86 mmHg | Mạch 76 l/p | SpO2 98% | Nhiệt độ 36.7 °C | Nhịp thở 18 l/p | BMI 24.2 (70kg/170cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Bệnh nhân tái khám định kỳ tăng huyết áp; ghi nhận đôi lúc nặng đầu vùng chẩm vào buổi sáng sớm khi thời tiết thay đổi, không đau ngực, không khó thở khi nằm, ngủ 6.5 tiếng/đêm.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Dị ứng Penicillin (nổi mề đay toàn thân năm 2021). Tiền sử tăng huyết áp 4 năm, rối loạn mỡ máu nhẹ, bố bị tăng huyết áp. Không hút thuốc lá.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Tỉnh táo, tiếp xúc tốt, niêm hồng, không phù chi dưới. Tim đều T1 T2 rõ, chưa nghe âm thổi bất thường; phổi trong không ran. Huyết áp còn ngưỡng tiền tăng HA nhẹ (138/86 mmHg), LDL-C tăng nhẹ (3.1 mmol/L), cần tối ưu kiểm soát HA mục tiêu < 130/80 mmHg.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Duy trì Amlodipine 5mg (1 viên sáng sau ăn), bổ sung tư vấn giảm muối (< 5g/ngày), đi bộ nhanh 30 phút/ngày, đo HA sáng - tối ghi sổ theo dõi.\n"
            "Hẹn tái khám: 14 ngày"
        ),
    ),
    2: (
        "HA 124/78 mmHg | Mạch 92 l/p | SpO2 97% | Nhiệt độ 36.6 °C | Nhịp thở 19 l/p | BMI 22.8 (58kg/159cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Bệnh nhân than hồi hộp đánh trống ngực từng cơn ngắn 5–10 phút khi leo cầu thang hoặc căng thẳng công việc; không ngất, không đau thắt ngực lan tay trái.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Chưa ghi nhận dị ứng thuốc / thực phẩm. Rung nhĩ cơn kịch phát chẩn đoán 1 năm, CHA2DS2-VASc = 1.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Tỉnh, da niêm hồng. Nghe tim nhịp nhanh nhẹ 92 l/p, thỉnh thoảng ngoại tâm thu rải rác; phổi thông khí đều hai bên. Điện tâm đồ lúc nghỉ ghi nhận nhịp xoang kèm vài nhịp nhĩ đến sớm.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Chỉ định đeo Holter ECG 24 giờ đánh giá gánh nặng rung nhĩ, tiếp tục Bisoprolol 2.5mg kiểm soát tần số thất, tránh caffeine và thức khuya.\n"
            "Hẹn tái khám: 7 ngày"
        ),
    ),
    3: (
        "HA 130/80 mmHg | Mạch 68 l/p | SpO2 98% | Nhiệt độ 36.5 °C | Nhịp thở 17 l/p | BMI 24.6 (72kg/171cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Tái khám tháng thứ 6 sau can thiệp đặt 1 stent phủ thuốc nhánh LAD. Hiện sinh hoạt nhẹ bình thường, không cơn đau thắt ngực khi đi bộ 500m, không khó thở kịch phát về đêm.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Kích ứng dạ dày với Aspirin liều cao (>325mg); dung nạp tốt Aspirin 81mg bao tan trong ruột. Đái tháo đường type 2 đang kiểm soát ổn định.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Huyết động ổn định (HA 130/80 mmHg, mạch 68 l/p). Tim đều rõ, không ran ứ huyết phổi, không xuất huyết dưới da hay tiêu hóa khi dùng kháng kết tập tiểu cầu kép.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Tiếp tục phác đồ DAPT (Aspirin 81mg + Clopidogrel 75mg) kết hợp Atorvastatin 20mg tối và bảo vệ dạ dày khi cần. Kiểm tra lại bộ lipid máu & men gan sau 1 tháng.\n"
            "Hẹn tái khám: 1 tháng"
        ),
    ),
    4: (
        "HA 116/72 mmHg | Mạch 74 l/p | SpO2 99% | Nhiệt độ 36.6 °C | Nhịp thở 16 l/p | BMI 20.8 (52kg/158cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Bệnh nhân khám theo dõi hở van hai lá mức độ nhẹ định kỳ, sinh hoạt và tập yoga đều đặn, thi thoảng mệt nhẹ cuối ngày nhưng tự hết khi nghỉ.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Chưa ghi nhận dị ứng thuốc / thực phẩm. Siêu âm tim Doppler gần nhất: EF 66%, hở van 2 lá 1.5/4, buồng tim không giãn.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Tổng trạng tốt, mạch rõ đều 74 l/p, nghe mỏm tim âm thổi tâm thu nhẹ 1/6 không lan. Chưa có chỉ định can thiệp thuốc hạ áp hay lợi tiểu.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Duy trì lối sống lành mạnh, vệ sinh răng miệng kỹ phòng viêm nội tâm mạc nhiễm khuẩn, siêu âm tim kiểm tra lại sau 6 tháng.\n"
            "Hẹn tái khám: 1 tháng"
        ),
    ),
    5: (
        "HA 94/58 mmHg | Mạch 112 l/p | SpO2 97% | Nhiệt độ 37.6 °C | Nhịp thở 28 l/p | BMI 15.8 (18kg/107cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Trẻ ho có đàm trắng 3 ngày, khò khè nhẹ về tối, sốt nhẹ 37.6°C, ăn uống được khoảng 80% khẩu phần, không nôn ói, ngủ hơi trằn trọc.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Chưa ghi nhận dị ứng thuốc. Tiêm chủng đầy đủ theo lịch tiêm chủng mở rộng.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Trẻ tỉnh, chơi ngoan, môi hồng, SpO2 97% khí trời, không co kéo cơ hô hấp phụ. Phổi nghe ít ran ngáy và ran ẩm nhỏ hạt hai đáy, họng sung huyết nhẹ.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Khí dung NaCl 0.9% sáng – tối 10 phút, vỗ rung long đàm, bú/uống đủ nước ấm. Hướng dẫn phụ huynh các dấu hiệu nặng cần nhập viện ngay (thở nhanh, rút lõm ngực, tím tái).\n"
            "Hẹn tái khám: 3 ngày"
        ),
    ),
    6: (
        "HA 90/56 mmHg | Mạch 118 l/p | SpO2 98% | Nhiệt độ 38.1 °C | Nhịp thở 26 l/p | BMI 15.2 (15.5kg/101cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Trẻ sốt 2 ngày nay (đỉnh 38.6°C), đau họng khi nuốt, biếng ăn, ho khan nhẹ, không tiêu chảy.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Dị ứng Amoxicillin (phát ban da nhẹ sau uống) — lưu ý tuyệt đối không kê nhóm Penicillin/Amoxicillin!\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Trẻ tỉnh, hơi mệt khi sốt, niêm họng đỏ rực, hai amidan sưng to độ 2–3 có vài chấm giả mạc trắng, hạch góc hàm hai bên di động ấn đau nhẹ. Phổi trong.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Hạ sốt Paracetamol 15mg/kg khi sốt ≥ 38.5°C, chuyển nhóm kháng sinh Macrolid (Azithromycin) do dị ứng Amoxicillin, bù điện giải Oresol đường uống.\n"
            "Hẹn tái khám: 3 ngày"
        ),
    ),
    7: (
        "HA 98/62 mmHg | Mạch 94 l/p | SpO2 99% | Nhiệt độ 36.8 °C | Nhịp thở 22 l/p | BMI 16.4 (24kg/121cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Tái khám quản lý hen phế quản ngoại trú: trong 4 tuần qua trẻ không lên cơn khó thở ban đêm, vận động học thể dục tốt, chỉ xịt cắt cơn 1 lần khi trời trở lạnh.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Dị ứng phấn hoa, mạt bụi nhà. Viêm mũi dị ứng phối hợp.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "SpO2 99%, thông khí phổi rõ hai bên, không ran rít ran ngáy. Điểm kiểm soát hen trẻ em (C-ACT) đạt 23/27 — kiểm soát tốt.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Tiếp tục thuốc xịt dự phòng liều thấp và giữ bình Salbutamol cắt cơn mang theo, súc miệng sau mỗi lần xịt, theo dõi lưu lượng đỉnh hàng tuần.\n"
            "Hẹn tái khám: 1 tháng"
        ),
    ),
    8: (
        "HA 118/74 mmHg | Mạch 78 l/p | SpO2 99% | Nhiệt độ 36.6 °C | Nhịp thở 17 l/p | BMI 21.3 (63kg/172cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "HỒ SƠ BẢO MẬT CAO (RESTRICTED): Bệnh nhân mệt mỏi kéo dài 6 tuần, giảm hứng thú trong công việc, thức giấc sớm lúc 4h sáng (ngủ ~5h/đêm), ăn kém ngon miệng.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Dị ứng NSAIDs / Ibuprofen (khó thở nhẹ, co thắt phế quản). Không tiền sử sử dụng chất kích thích, không ghi nhận ý định tự hại.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Bệnh nhân tỉnh, tiếp xúc hợp tác, định hướng lực không gian – thời gian tốt, khí sắc trầm mức độ vừa (thang PHQ-9 = 13 điểm), tư duy logic không hoang tưởng ảo giác.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Tiếp tục liệu pháp nhận thức hành vi (CBT) kết hợp Sertraline 50mg (0.5 viên buổi sáng tuần đầu, đánh giá dung nạp), thực hành vệ sinh giấc ngủ và vận động ánh sáng sớm.\n"
            "Hẹn tái khám: 14 ngày"
        ),
    ),
    9: (
        "HA 122/76 mmHg | Mạch 84 l/p | SpO2 99% | Nhiệt độ 36.7 °C | Nhịp thở 18 l/p | BMI 20.5 (53kg/161cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "HỒ SƠ BẢO MẬT CAO (RESTRICTED): Tái khám tuần thứ 6 liệu trình trị liệu rối loạn lo âu lan tỏa; số cơn hồi hộp lo âu giảm rõ rệt (từ 4 cơn/tuần còn 1 cơn nhẹ), ngủ được 6 tiếng/đêm.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Chưa ghi nhận dị ứng thuốc. Đáp ứng tốt với liệu pháp tâm lý nhận thức hành vi.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Tỉnh táo, sắc mặt tươi hơn lần khám trước, thang điểm GAD-7 giảm từ 14 xuống 8 điểm. Sinh hiệu ổn định, không run tay, tuyến giáp không to.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Duy trì kỹ thuật thở cơ hoành 4-7-8, tiếp tục buổi CBT tuần thứ 7 và theo dõi nhật ký giấc ngủ.\n"
            "Hẹn tái khám: 14 ngày"
        ),
    ),
    10: (
        "HA 120/78 mmHg | Mạch 72 l/p | SpO2 99% | Nhiệt độ 36.6 °C | Nhịp thở 16 l/p | BMI 22.4 (67kg/173cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "HỒ SƠ BẢO MẬT CAO (RESTRICTED): Khó vào giấc ngủ > 45 phút kéo dài 1 tháng do áp lực trực đêm và làm việc trước màn hình muộn, ban ngày kém tập trung.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Chưa ghi nhận dị ứng thuốc. Uống 3 cốc cà phê/ngày, chưa dùng thuốc an thần.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Khám nội khoa và thần kinh khu trú bình thường, thang ISI = 14 điểm (mất ngủ mức độ nhẹ-vừa không thực tổn).\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Can thiệp không dùng thuốc CBT-I: cắt caffeine sau 14h, tắt màn hình xanh 60 phút trước ngủ, cố định giờ thức dậy mỗi sáng.\n"
            "Hẹn tái khám: 14 ngày"
        ),
    ),
    11: (
        "HA 120/75 mmHg | Mạch 78 l/p | SpO2 99% | Nhiệt độ 36.9 °C | Nhịp thở 18 l/p | BMI 22.9 (58kg/159cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Hậu phẫu ngày 3 sau cắt ruột thừa viêm nội soi: đã trung tiện, bớt đau âm ỉ vùng hố chậu phải, không buồn nôn, không sốt, bắt đầu ăn cháo loãng dung nạp tốt.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Dị ứng Cefuroxime (ngứa nhẹ quanh miệng). Không tiền sử rối loạn đông máu.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Bệnh nhân tỉnh, da niêm hồng, sinh hiệu ổn định (36.9°C). Ba lỗ trocar bụng khô sạch, không rỉ dịch mủ, không sưng đỏ quanh chân chỉ; bụng mềm, nhu động ruột tốt.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Thay băng vô khuẩn hàng ngày, tăng dần chế độ ăn mềm giàu đạm, đi lại nhẹ chống dính ruột. Đủ điều kiện xuất viện ngày mai và hẹn cắt chỉ ngày thứ 7.\n"
            "Hẹn tái khám: 7 ngày"
        ),
    ),
    12: (
        "HA 128/82 mmHg | Mạch 74 l/p | SpO2 98% | Nhiệt độ 36.7 °C | Nhịp thở 17 l/p | BMI 25.4 (76kg/173cm)",
        (
            "[S - Lý do khám & Triệu chứng]\n"
            "Khám hội chẩn Ngoại tiêu hóa chuẩn bị phẫu thuật cắt túi mật nội soi chương trình: thi thoảng đầy tức hạ sườn phải sau bữa ăn nhiều dầu mỡ, hiện không đau quặn mật, không sốt vàng da.\n\n"
            "[Tiền sử & Dị ứng]\n"
            "Chưa ghi nhận dị ứng thuốc. Siêu âm bụng: sỏi túi mật đơn độc 11mm, thành túi mật không dày, ống mật chủ không giãn.\n\n"
            "[O/A - Khám thực thể & Nhận định]\n"
            "Bụng mềm, dấu Murphy âm tính, không phản ứng thành bụng, kết mạc mắt không vàng. Xét nghiệm tiền phẫu chức năng gan – đông máu trong giới hạn an toàn.\n\n"
            "[P - Hướng xử trí & Tái khám]\n"
            "Lên lịch mổ nội soi chương trình tuần tới, hướng dẫn chế độ ăn ít chất béo bão hòa, nhập viện trước mổ 1 ngày làm khám tiền mê.\n"
            "Hẹn tái khám: 7 ngày"
        ),
    ),
}


def _seed_sample_appointments_if_empty(db: Session) -> None:
    if db.scalar(select(Appointment).limit(1)) is not None:
        return
    p1 = db.get(Patient, 1)
    p4 = db.get(Patient, 4)
    if p1 is None or p4 is None:
        return
    samples = [
        Appointment(
            patient_id=p4.id,
            department_id=p4.department_id,
            assigned_doctor_id=None,
            triage_nurse_id=None,
            reason="Khám định kỳ hở van hai lá, đôi lúc hồi hộp nhẹ cuối ngày.",
            preferred_date="2026-12-16",
            priority="NORMAL",
            status="WAITING",
        ),
        Appointment(
            patient_id=p1.id,
            department_id=p1.department_id,
            assigned_doctor_id=2 if db.get(User, 2) is not None else None,
            triage_nurse_id=5 if db.get(User, 5) is not None else None,
            reason="Đo huyết áp tại nhà sáng nay tăng 146/90 mmHg, hơi đau đầu vùng gáy.",
            preferred_date="2026-12-15",
            priority="URGENT",
            triage_vitals="HA 146/90 mmHg | Mạch 82 l/p | SpO2 98% | Nhiệt độ 36.7 °C | Nhịp thở 18 l/p",
            triage_notes="Đã sàng lọc sinh hiệu tại quầy Điều dưỡng, ưu tiên chuyển BS. Trần Quang Minh.",
            status="TRIAGED",
        ),
    ]
    db.add_all(samples)
    db.commit()


def _enrich_existing_seed_clinical_data(db: Session) -> None:
    """Làm giàu an toàn (idempotent) 12 bệnh nhân & 12 hồ sơ seed cũ trong DB hiện có mà không ghi đè dữ liệu người dùng tạo mới."""
    changed = False
    for pid, (blood_type, allergies, chronic, insurance) in RICH_PATIENT_PROFILES.items():
        pt = db.get(Patient, pid)
        if pt is None:
            continue
        if pt.blood_type == "Chưa xác định":
            pt.blood_type = blood_type
            pt.allergies = allergies
            pt.chronic_conditions = chronic
            pt.insurance_code = insurance
            changed = True

    for rid, (rich_vitals, rich_notes) in RICH_RECORD_CLINICAL_DATA.items():
        rec = db.get(MedicalRecord, rid)
        if rec is None:
            continue
        # Chỉ nâng cấp bản ghi seed cũ đang ở dạng 1 dòng ngắn chưa có cấu trúc SOAP
        if "[S - " not in (rec.clinical_notes or "") and len(rec.clinical_notes or "") < 140:
            rec.vitals_summary = rich_vitals
            rec.clinical_notes = rich_notes
            changed = True

    # Bổ sung phiếu xét nghiệm thứ 2 cho BN-001 nếu mới chỉ có 1 phiếu gốc (giúp biểu đồ/bảng xét nghiệm trực quan hơn)
    p1 = db.get(Patient, 1)
    if p1 is not None:
        p1_lab_names = {
            name for name in db.scalars(select(LabResult.test_name).where(LabResult.patient_id == 1)).all()
        }
        if "Đường huyết lúc đói & HbA1c" not in p1_lab_names:
            db.add(
                LabResult(
                    patient_id=1,
                    department_id=p1.department_id,
                    test_name="Đường huyết lúc đói & HbA1c",
                    result_value="Glucose 5.2 mmol/L · HbA1c 5.4%",
                    reference_range="Glucose 3.9–5.5 mmol/L · HbA1c < 5.7%",
                    interpretation="Đường huyết trong giới hạn bình thường, duy trì chế độ ăn hiện tại.",
                )
            )
            changed = True
        if "Chức năng thận (Creatinin / eGFR)" not in p1_lab_names:
            db.add(
                LabResult(
                    patient_id=1,
                    department_id=p1.department_id,
                    test_name="Chức năng thận (Creatinin / eGFR)",
                    result_value="Creatinin 82 µmol/L · eGFR 94 mL/phút",
                    reference_range="Creatinin 62–106 µmol/L · eGFR > 90",
                    interpretation="Chức năng lọc cầu thận ổn định, chưa ghi nhận tổn thương cơ quan đích do tăng HA.",
                )
            )
            changed = True

    if changed:
        db.commit()


def seed_database(db: Session) -> None:
    """Khởi tạo dữ liệu bệnh viện mẫu thực tế (idempotent — chỉ tạo nếu DB đang trống)."""
    existing_dept = db.scalar(select(Department).limit(1))
    if existing_dept is not None:
        if db.get(LabSecurityConfig, 1) is None:
            db.add(LabSecurityConfig(id=1))
            db.commit()
        _seed_sample_appointments_if_empty(db)
        _enrich_existing_seed_clinical_data(db)
        return

    # 1. Khoa phòng
    depts = [
        Department(id=1, code="CARD", name="Khoa Tim mạch"),
        Department(id=2, code="PED", name="Khoa Nhi"),
        Department(id=3, code="PSYCH", name="Khoa Tâm thần"),
        Department(id=4, code="SURG", name="Khoa Ngoại tổng hợp"),
    ]
    db.add_all(depts)
    db.flush()

    pw_hash = hash_password(DEFAULT_DEMO_PASSWORD)

    # 2. Tài khoản người dùng (4 vai trò bệnh viện thực tế)
    users = [
        User(
            id=1,
            email="admin@aegishealth.vn",
            password_hash=pw_hash,
            full_name="Nguyễn Hữu Phú (Quản trị & SOC)",
            role="ADMIN",
            department_id=None,
            shift_start_hour=0,
            shift_end_hour=24,
        ),
        User(
            id=2,
            email="bs.minh@aegishealth.vn",
            password_hash=pw_hash,
            full_name="BS. Trần Quang Minh",
            role="DOCTOR",
            department_id=1,
            shift_start_hour=7,
            shift_end_hour=19,
        ),
        User(
            id=3,
            email="bs.hung@aegishealth.vn",
            password_hash=pw_hash,
            full_name="BS. Lê Văn Hùng",
            role="DOCTOR",
            department_id=2,
            shift_start_hour=7,
            shift_end_hour=19,
        ),
        User(
            id=4,
            email="bs.lan@aegishealth.vn",
            password_hash=pw_hash,
            full_name="BS. Phạm Thị Lan",
            role="DOCTOR",
            department_id=3,
            shift_start_hour=8,
            shift_end_hour=17,
        ),
        User(
            id=5,
            email="dd.hoa@aegishealth.vn",
            password_hash=pw_hash,
            full_name="ĐD. Võ Thị Hoa",
            role="NURSE",
            department_id=1,
            shift_start_hour=7,
            shift_end_hour=19,
        ),
        User(
            id=6,
            email="bn.an@aegishealth.vn",
            password_hash=pw_hash,
            full_name="Nguyễn Văn An",
            role="PATIENT",
            department_id=1,
            shift_start_hour=0,
            shift_end_hour=24,
        ),
        User(
            id=7,
            email="bn.binh@aegishealth.vn",
            password_hash=pw_hash,
            full_name="Trần Thị Bình",
            role="PATIENT",
            department_id=1,
            shift_start_hour=0,
            shift_end_hour=24,
        ),
    ]
    db.add_all(users)
    db.flush()

    # 3. 12 Bệnh nhân phân bổ ở 4 khoa (kèm nhóm máu, dị ứng, bệnh nền, mã BHYT)
    patients_data = [
        (1, "BN-001", "Nguyễn Văn An", "1986-04-12", "Nam", "0901-112-001", "079086***101", 1, 6),
        (2, "BN-002", "Trần Thị Bình", "1979-09-23", "Nữ", "0901-112-002", "079179***102", 1, 7),
        (3, "BN-003", "Lê Hoàng Cường", "1968-11-04", "Nam", "0901-112-003", "079068***103", 1, None),
        (4, "BN-004", "Phạm Minh Dung", "1991-02-17", "Nữ", "0901-112-004", "079191***104", 1, None),
        (5, "BN-005", "Bé Hoàng Gia Bảo", "2019-06-08", "Nam", "0902-223-005", "079219***105", 2, None),
        (6, "BN-006", "Bé Đặng Ngọc Hân", "2021-01-19", "Nữ", "0902-223-006", "079321***106", 2, None),
        (7, "BN-007", "Bé Bùi Tuấn Kiệt", "2017-10-30", "Nam", "0902-223-007", "079217***107", 2, None),
        (8, "BN-008", "Đỗ Thanh Lâm", "1994-07-15", "Nam", "0903-334-008", "079094***108", 3, None),
        (9, "BN-009", "Ngô Thị Mai", "1989-12-03", "Nữ", "0903-334-009", "079189***109", 3, None),
        (10, "BN-010", "Vũ Quốc Nam", "1997-05-22", "Nam", "0903-334-010", "079097***110", 3, None),
        (11, "BN-011", "Trịnh Thị Oanh", "1975-08-14", "Nữ", "0904-445-011", "079175***111", 4, None),
        (12, "BN-012", "Hồ Đức Phúc", "1983-03-27", "Nam", "0904-445-012", "079083***112", 4, None),
    ]
    patients = []
    for pid, code, name, dob, gender, phone, nid, dept_id, uid in patients_data:
        blood_type, allergies, chronic, insurance = RICH_PATIENT_PROFILES[pid]
        patients.append(
            Patient(
                id=pid,
                patient_code=code,
                full_name=name,
                dob=dob,
                gender=gender,
                phone=phone,
                national_id_masked=nid,
                blood_type=blood_type,
                allergies=allergies,
                chronic_conditions=chronic,
                insurance_code=insurance,
                department_id=dept_id,
                user_id=uid,
            )
        )
    db.add_all(patients)
    db.flush()

    # 4. Phân công Bác sĩ — Bệnh nhân phụ trách
    assignments = [
        DoctorPatientAssignment(doctor_user_id=2, patient_id=1),
        DoctorPatientAssignment(doctor_user_id=2, patient_id=2),
        DoctorPatientAssignment(doctor_user_id=2, patient_id=3),
        DoctorPatientAssignment(doctor_user_id=2, patient_id=4),
        DoctorPatientAssignment(doctor_user_id=3, patient_id=5),
        DoctorPatientAssignment(doctor_user_id=3, patient_id=6),
        DoctorPatientAssignment(doctor_user_id=3, patient_id=7),
        DoctorPatientAssignment(doctor_user_id=4, patient_id=8),
        DoctorPatientAssignment(doctor_user_id=4, patient_id=9),
        DoctorPatientAssignment(doctor_user_id=4, patient_id=10),
        DoctorPatientAssignment(doctor_user_id=2, patient_id=11),
    ]
    db.add_all(assignments)

    # 5. 12 Hồ sơ bệnh án đầy đủ SOAP + 6 sinh hiệu + BMI
    records_meta = [
        (1, 1, 1, 2, "I10", "Tăng huyết áp nguyên phát độ 2", "NORMAL"),
        (2, 2, 1, 2, "I48.0", "Rung nhĩ cơn kịch phát", "NORMAL"),
        (3, 3, 1, 2, "I25.1", "Bệnh tim thiếu máu cục bộ mạn", "NORMAL"),
        (4, 4, 1, 2, "I34.0", "Hở van hai lá mức độ nhẹ", "NORMAL"),
        (5, 5, 2, 3, "J21.9", "Viêm tiểu phế quản cấp ở trẻ nhỏ", "NORMAL"),
        (6, 6, 2, 3, "J03.9", "Viêm amidan cấp mủ", "NORMAL"),
        (7, 7, 2, 3, "J45.0", "Hen phế quản dị ứng kiểm soát tốt", "NORMAL"),
        (8, 8, 3, 4, "F32.1", "Giai đoạn trầm cảm mức độ vừa", "RESTRICTED"),
        (9, 9, 3, 4, "F41.1", "Rối loạn lo âu lan tỏa", "RESTRICTED"),
        (10, 10, 3, 4, "F51.0", "Rối loạn giấc ngủ không thực tổn", "RESTRICTED"),
        (11, 11, 4, 2, "K35.8", "Hậu phẫu nội soi ruột thừa ngày 3", "NORMAL"),
        (12, 12, 4, None, "K80.2", "Sỏi túi mật không biến chứng", "NORMAL"),
    ]
    records = [
        MedicalRecord(
            id=rid,
            patient_id=pid,
            department_id=dept_id,
            assigned_doctor_id=doc_id,
            icd10_code=icd,
            diagnosis=diag,
            clinical_notes=RICH_RECORD_CLINICAL_DATA[rid][1],
            vitals_summary=RICH_RECORD_CLINICAL_DATA[rid][0],
            sensitivity_level=sens,
        )
        for rid, pid, dept_id, doc_id, icd, diag, sens in records_meta
    ]
    db.add_all(records)

    # 6. Kết quả xét nghiệm phong phú
    labs = [
        LabResult(
            id=i,
            patient_id=i,
            department_id=records_meta[i - 1][2],
            test_name="Lipid máu toàn phần" if i <= 4 else ("CRP định lượng" if i <= 7 else "Cortisol huyết thanh sáng"),
            result_value="LDL 3.1 mmol/L" if i <= 4 else ("14.2 mg/L" if i <= 7 else "465 nmol/L"),
            reference_range="< 2.6 mmol/L" if i <= 4 else ("< 5.0 mg/L" if i <= 7 else "138–635 nmol/L"),
            interpretation="Cần điều chỉnh chế độ ăn & theo dõi định kỳ" if i <= 4 else "Theo dõi lâm sàng theo phác đồ khoa",
        )
        for i in range(1, 13)
    ]
    labs.extend(
        [
            LabResult(
                patient_id=1,
                department_id=1,
                test_name="Đường huyết lúc đói & HbA1c",
                result_value="Glucose 5.2 mmol/L · HbA1c 5.4%",
                reference_range="Glucose 3.9–5.5 mmol/L · HbA1c < 5.7%",
                interpretation="Đường huyết trong giới hạn bình thường, duy trì chế độ ăn hiện tại.",
            ),
            LabResult(
                patient_id=1,
                department_id=1,
                test_name="Chức năng thận (Creatinin / eGFR)",
                result_value="Creatinin 82 µmol/L · eGFR 94 mL/phút",
                reference_range="Creatinin 62–106 µmol/L · eGFR > 90",
                interpretation="Chức năng lọc cầu thận ổn định, chưa ghi nhận tổn thương cơ quan đích do tăng HA.",
            ),
        ]
    )
    db.add_all(labs)

    # 7. Đơn thuốc mẫu
    prescriptions = [
        Prescription(
            id=1,
            patient_id=1,
            doctor_user_id=2,
            medication_name="Amlodipine 5mg",
            dosage="1 viên/ngày · 30 ngày",
            instructions="Uống sau ăn sáng hằng ngày, đo huyết áp tại nhà sáng và tối.",
        ),
        Prescription(
            id=2,
            patient_id=2,
            doctor_user_id=2,
            medication_name="Bisoprolol 2.5mg",
            dosage="1 viên/ngày · 30 ngày",
            instructions="Uống sau ăn sáng, theo dõi nhịp tim trước khi uống (ngưng báo bác sĩ nếu mạch < 55 l/p).",
        ),
        Prescription(
            id=3,
            patient_id=3,
            doctor_user_id=2,
            medication_name="Atorvastatin 20mg",
            dosage="1 viên/ngày · 30 ngày",
            instructions="Uống buổi tối trước khi ngủ, kết hợp duy trì kháng kết tập tiểu cầu.",
        ),
        Prescription(
            id=4,
            patient_id=5,
            doctor_user_id=3,
            medication_name="NaCl 0.9% khí dung",
            dosage="2 lần/ngày · 5 ngày",
            instructions="Khí dung sáng - tối mỗi lần 10 phút, vỗ rung long đàm sau khí dung.",
        ),
        Prescription(
            id=5,
            patient_id=8,
            doctor_user_id=4,
            medication_name="Sertraline 50mg",
            dosage="0.5 viên/ngày · 14 ngày",
            instructions="Uống cố định buổi sáng sau ăn, tái khám đánh giá đáp ứng sau 2 tuần.",
        ),
    ]
    db.add_all(prescriptions)

    # 8. Lab Security Config mặc định bật lỗ hổng thực nghiệm để đối chứng Monitor vs Enforce
    db.add(
        LabSecurityConfig(
            id=1,
            vuln_bola_records=True,
            vuln_bfla_endpoints=True,
            vuln_bopla_mass_assignment=True,
        )
    )
    db.commit()
    _seed_sample_appointments_if_empty(db)
