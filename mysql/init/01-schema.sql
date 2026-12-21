-- EHR core schema (MySQL 8). ID dùng UUID (CHAR(36)).
SET NAMES utf8mb4;

CREATE TABLE roles (
  id TINYINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  name VARCHAR(30) NOT NULL UNIQUE          -- patient, doctor, nurse, admin
) ENGINE=InnoDB;

INSERT INTO roles (name) VALUES ('patient'),('doctor'),('nurse'),('admin');

CREATE TABLE users (
  id CHAR(36) PRIMARY KEY,
  email VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role_id TINYINT UNSIGNED NOT NULL,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  FOREIGN KEY (role_id) REFERENCES roles(id)
) ENGINE=InnoDB;

CREATE TABLE patients (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NULL UNIQUE,             -- tài khoản đăng nhập của bệnh nhân
  full_name VARCHAR(150) NOT NULL,
  date_of_birth DATE NOT NULL,
  gender ENUM('male','female','other') NOT NULL,
  phone VARCHAR(20),
  address VARCHAR(255),
  emergency_contact VARCHAR(150),
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

CREATE TABLE practitioners (
  id CHAR(36) PRIMARY KEY,
  user_id CHAR(36) NOT NULL UNIQUE,
  full_name VARCHAR(150) NOT NULL,
  specialty VARCHAR(100),
  department VARCHAR(100),
  license_no VARCHAR(50),
  FOREIGN KEY (user_id) REFERENCES users(id)
) ENGINE=InnoDB;

-- Ai được phép xem bệnh nhân nào (nền tảng để kiểm tra BOLA)
CREATE TABLE care_team (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  practitioner_id CHAR(36) NOT NULL,
  patient_id CHAR(36) NOT NULL,
  valid_from DATE NOT NULL,
  valid_to DATE NULL,
  UNIQUE KEY uq_care (practitioner_id, patient_id, valid_from),
  KEY idx_care_patient (patient_id),
  FOREIGN KEY (practitioner_id) REFERENCES practitioners(id),
  FOREIGN KEY (patient_id) REFERENCES patients(id)
) ENGINE=InnoDB;

CREATE TABLE encounters (
  id CHAR(36) PRIMARY KEY,
  patient_id CHAR(36) NOT NULL,
  practitioner_id CHAR(36) NOT NULL,
  type ENUM('outpatient','inpatient','emergency') NOT NULL,
  reason VARCHAR(255),
  started_at DATETIME NOT NULL,
  ended_at DATETIME NULL,
  KEY idx_enc_patient (patient_id, started_at),
  FOREIGN KEY (patient_id) REFERENCES patients(id),
  FOREIGN KEY (practitioner_id) REFERENCES practitioners(id)
) ENGINE=InnoDB;

CREATE TABLE diagnoses (
  id CHAR(36) PRIMARY KEY,
  encounter_id CHAR(36) NOT NULL,
  patient_id CHAR(36) NOT NULL,
  icd10_code VARCHAR(10),
  description VARCHAR(255) NOT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_dx_patient (patient_id),
  FOREIGN KEY (encounter_id) REFERENCES encounters(id),
  FOREIGN KEY (patient_id) REFERENCES patients(id)
) ENGINE=InnoDB;

CREATE TABLE prescriptions (
  id CHAR(36) PRIMARY KEY,
  encounter_id CHAR(36) NOT NULL,
  patient_id CHAR(36) NOT NULL,
  drug_name VARCHAR(150) NOT NULL,
  dosage VARCHAR(100),
  frequency VARCHAR(100),
  duration_days SMALLINT UNSIGNED,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_rx_patient (patient_id),
  FOREIGN KEY (encounter_id) REFERENCES encounters(id),
  FOREIGN KEY (patient_id) REFERENCES patients(id)
) ENGINE=InnoDB;

CREATE TABLE lab_results (
  id CHAR(36) PRIMARY KEY,
  encounter_id CHAR(36) NOT NULL,
  patient_id CHAR(36) NOT NULL,
  test_name VARCHAR(150) NOT NULL,
  value VARCHAR(100),
  unit VARCHAR(30),
  reference_range VARCHAR(60),
  resulted_at DATETIME NOT NULL,
  KEY idx_lab_patient (patient_id),
  FOREIGN KEY (encounter_id) REFERENCES encounters(id),
  FOREIGN KEY (patient_id) REFERENCES patients(id)
) ENGINE=InnoDB;

CREATE TABLE vitals (
  id CHAR(36) PRIMARY KEY,
  encounter_id CHAR(36) NOT NULL,
  patient_id CHAR(36) NOT NULL,
  heart_rate SMALLINT UNSIGNED,
  bp_systolic SMALLINT UNSIGNED,
  bp_diastolic SMALLINT UNSIGNED,
  temperature_c DECIMAL(4,1),
  spo2 TINYINT UNSIGNED,
  recorded_at DATETIME NOT NULL,
  KEY idx_vital_patient (patient_id),
  FOREIGN KEY (encounter_id) REFERENCES encounters(id),
  FOREIGN KEY (patient_id) REFERENCES patients(id)
) ENGINE=InnoDB;

-- Nhật ký API: nguồn dữ liệu huấn luyện/phát hiện BOLA
CREATE TABLE api_access_logs (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  request_ts DATETIME(3) NOT NULL,
  user_id CHAR(36) NULL,
  role VARCHAR(30) NULL,
  method VARCHAR(10) NOT NULL,
  endpoint VARCHAR(255) NOT NULL,           -- dạng chuẩn hoá: /api/patients/{id}/records
  resource_type VARCHAR(50) NULL,
  resource_id CHAR(36) NULL,                -- ID đối tượng được truy cập
  owner_patient_id CHAR(36) NULL,           -- bệnh nhân sở hữu đối tượng
  status_code SMALLINT UNSIGNED NOT NULL,
  ip VARCHAR(45) NULL,
  user_agent VARCHAR(255) NULL,
  is_authorized BOOLEAN NULL,               -- kết quả kiểm tra quyền thực tế
  label ENUM('normal','bola_attack') NULL,  -- nhãn cho huấn luyện AI
  KEY idx_log_user_ts (user_id, request_ts),
  KEY idx_log_resource (resource_id),
  KEY idx_log_label (label)
) ENGINE=InnoDB;

CREATE TABLE bola_alerts (
  id BIGINT UNSIGNED PRIMARY KEY AUTO_INCREMENT,
  user_id CHAR(36) NOT NULL,
  score DECIMAL(5,4) NOT NULL,              -- điểm bất thường từ mô hình AI
  window_start DATETIME NOT NULL,
  window_end DATETIME NOT NULL,
  action ENUM('alert','blocked') NOT NULL DEFAULT 'alert',
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  KEY idx_alert_user (user_id, created_at)
) ENGINE=InnoDB;
