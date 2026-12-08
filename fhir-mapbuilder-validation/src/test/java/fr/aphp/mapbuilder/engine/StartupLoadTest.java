package fr.aphp.mapbuilder.engine;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;

import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.DefaultApplicationArguments;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;

/** The startup load: once the context is up, the IGs given with -ig go to the engine holder. */
class StartupLoadTest {

    @Test
    void theRefreshedContext_loadsTheIgsGivenWithDashIg_intoTheEngineHolder() {
        EngineHolder engineHolder = mock(EngineHolder.class);
        try (AnnotationConfigApplicationContext context = new AnnotationConfigApplicationContext()) {
            context.registerBean(EngineHolder.class, () -> engineHolder);
            context.registerBean(
                    ApplicationArguments.class,
                    () -> new DefaultApplicationArguments("-ig", "a.tgz", "x", "-ig", "b.tgz"));
            context.register(StartupLoad.class);
            context.refresh();
        }

        verify(engineHolder).loadAtStartup(List.of("a.tgz", "b.tgz"));
    }

    @Test
    void getIgs_extractsValuesThatFollowDashIg() {
        assertThat(StartupLoad.getIgs(new String[] {"-ig", "a.tgz", "x", "-ig", "b.tgz"}))
                .containsExactly("a.tgz", "b.tgz");
    }

    @Test
    void getIgs_ignoresATrailingDashIgWithNoValue() {
        assertThat(StartupLoad.getIgs(new String[] {"-ig"})).isEmpty();
    }
}
