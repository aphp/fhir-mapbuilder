package fr.aphp.mapbuilder.engine;

import java.util.ArrayList;
import java.util.List;
import org.springframework.boot.ApplicationArguments;
import org.springframework.context.ApplicationListener;
import org.springframework.context.event.ContextRefreshedEvent;
import org.springframework.stereotype.Component;

/** Loads the IGs given with -ig once the context is up; /health answers 503 until this load ends. */
@Component
public class StartupLoad implements ApplicationListener<ContextRefreshedEvent> {

    private static final org.slf4j.Logger log = org.slf4j.LoggerFactory.getLogger(StartupLoad.class);

    private final EngineHolder engineHolder;
    private final ApplicationArguments args;

    public StartupLoad(EngineHolder engineHolder, ApplicationArguments args) {
        this.engineHolder = engineHolder;
        this.args = args;
    }

    @Override
    public void onApplicationEvent(ContextRefreshedEvent event) {
        log.info("Application context refreshed. Initializing packages...");
        engineHolder.loadAtStartup(getIgs(args.getSourceArgs()));
    }

    // The values that follow each -ig
    static List<String> getIgs(String[] args) {
        List<String> igs = new ArrayList<>();
        for (int i = 0; i < args.length; i++) {
            if ("-ig".equals(args[i])) {
                if (i + 1 < args.length) {
                    igs.add(args[++i]);
                } else {
                    log.warn("Argument '-ig' provided without a value.");
                }
            }
        }
        return igs;
    }
}
