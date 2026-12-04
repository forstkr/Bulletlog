# Bulletlog Android 위젯 앱 (`com.forstkr.bulletlog.widget`)

기존 Bulletlog 웹앱(PWA)의 Firebase/Firestore(`entries` 컬렉션)에 직접 연동되는 초경량 Android 홈 화면 위젯 컴패니언 앱입니다.

## 주요 기능
- 오늘의 데일리 로그 전체 표시 (`○` 일정 및 시간, `•`/`×` 할 일, `-` 메모, `*` 중요, 1단계 들여쓰기, 완료 항목 하단 정렬)
- 위젯에서 할 일을 탭하면 즉시 `•` ↔ `×` 완료 토글 (먼슬리 연동 항목 `sourceMonthlyId`도 Firestore 배치로 함께 동기화)
- 상단 날짜 또는 일정/메모 탭 시 기존 Bulletlog 웹앱 바로 열기
- 우측 `↻` 수동 새로고침 + 30분 주기 백그라운드 동기화 + 자정 날짜 변경 자동 갱신

---

## 최초 1회 설정 가이드 (개인용 서명 APK & Google 로그인)

Android에서 Firebase Google 로그인이 정상 동작하려면 **APK 서명 키의 SHA-1 지문**이 Firebase 프로젝트에 등록되어야 합니다. 아래 3단계를 한 번만 설정하면 이후 GitHub Actions가 서명된 릴리즈 APK를 자동으로 빌드합니다.

### 1. 개인 서명 키스토어(.jks) 생성 및 SHA-1 확인
PC(또는 터미널)에서 아래 명령을 실행해 나만의 영구 서명 키를 만듭니다:

```bash
keytool -genkeypair -v \
  -keystore bulletlog-release.jks \
  -alias bulletlog \
  -keyalg RSA -keysize 2048 -validity 10000
```

생성 후 SHA-1 지문과 Base64 문자열을 출력합니다:

```bash
# SHA-1 지문 확인 (Firebase 콘솔 등록용)
keytool -list -v -keystore bulletlog-release.jks -alias bulletlog | grep SHA1

# Base64 인코딩 (GitHub Secrets ANDROID_KEYSTORE_BASE64 등록용)
base64 -w 0 bulletlog-release.jks   # macOS는: base64 -i bulletlog-release.jks
```

> **주의:** `bulletlog-release.jks` 파일과 비밀번호는 Git에 올리지 말고 개인 안전한 곳에 보관하세요.

### 2. Firebase 콘솔에 Android 앱 등록
1. [Firebase Console](https://console.firebase.google.com/) → 기존 Bulletlog 프로젝트 → **프로젝트 설정(톱니바퀴) → 일반 → 내 앱 → 앱 추가 → Android**
2. 패키지 이름에 정확히 **`com.forstkr.bulletlog.widget`** 입력
3. **디버그 서명 인증서 SHA-1** 칸에 1단계에서 확인한 **SHA-1 지문** 입력 후 등록
4. `google-services.json` 다운로드 (선택)

> **참고:** Firebase Authentication → Sign-in method에서 Google 로그인 제공업체가 이미 활성화되어 있으므로 별도 작업은 필요 없습니다.

### 3. GitHub Secrets 등록 (`Settings → Secrets and variables → Actions`)
기존 웹앱용 `VITE_FIREBASE_*` 및 `VITE_ALLOWED_EMAIL` 시크릿은 그대로 재사용됩니다. 아래 시크릿만 추가하면 됩니다:

| Secret 이름 | 값 |
|---|---|
| `ANDROID_KEYSTORE_BASE64` | 1단계에서 추출한 `bulletlog-release.jks` Base64 문자열 |
| `ANDROID_KEYSTORE_PASSWORD` | 키스토어 비밀번호 |
| `ANDROID_KEY_ALIAS` | `bulletlog` |
| `ANDROID_KEY_PASSWORD` | 키 비밀번호 (보통 키스토어 비밀번호와 동일) |
| `ANDROID_GOOGLE_SERVICES_JSON` | 2단계에서 받은 `google-services.json` 파일 내용 전체 *(또는 아래 2개로 대체 가능)* |

`ANDROID_GOOGLE_SERVICES_JSON` 대신 개별 값으로 넣고 싶다면:
- `ANDROID_FIREBASE_APP_ID`: Firebase 콘솔 Android 앱의 `1:...:android:...` App ID
- `ANDROID_GOOGLE_WEB_CLIENT_ID`: Firebase Authentication → Sign-in method → Google → **웹 SDK 구성의 웹 클라이언트 ID** (`...apps.googleusercontent.com`)

---

## 갤럭시에 설치 및 사용하기
1. GitHub 저장소 **Actions** 탭 → **Build Android Widget APK** 실행 결과 → 하단 **Artifacts**에서 **`bulletlog-widget-apk`** 다운로드 후 압축 해제
2. 갤럭시에서 `BulletlogWidget.apk` 실행해 설치 (*"출처를 알 수 없는 앱 설치 허용"* 1회 허용)
3. **Bulletlog 위젯** 앱을 열어 웹과 같은 Google 계정으로 **1회 로그인**
4. 갤럭시 홈 화면 빈 곳 길게 누르기 → **위젯** → **`Bulletlog 오늘`** 추가 후 원하는 크기로 조절
