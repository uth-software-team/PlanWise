# PlanWise backend image. Build context: Code/backend.
#   docker build -t planwise-backend Code/backend
# Configuration comes only from environment variables (see Code/backend/.env.example);
# no .env file is copied into the image.

FROM eclipse-temurin:25-jdk AS build
WORKDIR /workspace

# Gradle wrapper and build scripts first, so dependency downloads are cached between source changes.
COPY gradlew settings.gradle build.gradle ./
COPY gradle gradle
RUN chmod +x gradlew && ./gradlew dependencies --no-daemon -q > /dev/null

COPY src/main src/main
RUN ./gradlew bootJar --no-daemon -x test \
    && cp "$(ls build/libs/*.jar | grep -v -- '-plain.jar$')" app.jar

FROM eclipse-temurin:25-jre
WORKDIR /app
RUN groupadd --system app && useradd --system --gid app --no-create-home app
COPY --from=build /workspace/app.jar app.jar
USER app
EXPOSE 8080
ENTRYPOINT ["java", "-XX:MaxRAMPercentage=75", "-jar", "/app/app.jar"]
